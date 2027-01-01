import { randomUUID } from 'node:crypto';
import { createServer, type Server as HttpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { initSubsystems, createMcpServer, type Subsystems } from '../server.js';
import { probeHealth } from './health-check.js';
import { getConfig } from '../config.js';
import { searxngConfigured } from '../searxng/enabled.js';
import { createLogger } from '../logger.js';
import { ensureAdminToken, readAdminToken, tokenMatches } from './admin-token.js';
import { browserReadyForWork } from '../fetch/browser-acquire.js';
import { resetBreakers } from '../search/core/engine-base.js';
import { listEngineRecords } from '../search/core/engine-ledger.js';
import { refuseLoopbackTargets } from '../watch/ssrf.js';
import { isLoopbackBind, resolveApiToken } from './rest/auth.js';
import type { RestRouter } from './rest/router.js';
import { bodyCapFor, readJsonBodyCapped, BodyTooLargeError } from './rest/limits.js';

const log = createLogger('server');

/** One endpoint carries every tool, so it takes the cap of the tools that accept a document. */
const mcpBodyCap = (): number => bodyCapFor('extract');

/**
 * Server-level slow-loris guards. Without these, a slow-drip client stays under
 * the per-request byte cap yet holds a connection (and, since /v1 acquires a
 * concurrency slot before the body read, a slot) for Node's ~300s default
 * requestTimeout. These bounded defaults cut a slow body/headers off well
 * before that while leaving legit large crawls-over-REST room. Both are
 * env-overridable.
 */
const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;
const DEFAULT_HEADERS_TIMEOUT_MS = 60_000;

function envTimeoutMs(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw) {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return fallback;
}

/**
 * Parse `WIGOLO_SERVE_ALLOWED_ORIGINS`: comma-separated exact origins that may
 * reach the MCP transport from a client that sends `Origin` without a CORS
 * preflight (no CORS headers are sent). Matching is exact; any
 * entry with a wildcard (or the opaque `null` origin) is dropped, so the list
 * can never widen into "allow everything".
 */
export function parseAllowedOrigins(raw: string | undefined): Set<string> {
  const origins = new Set<string>();
  if (!raw) return origins;
  for (const part of raw.split(',')) {
    const origin = part.trim();
    if (!origin) continue;
    if (origin.includes('*') || origin === 'null') {
      log.warn('Ignoring invalid WIGOLO_SERVE_ALLOWED_ORIGINS entry (exact origins only)', { origin });
      continue;
    }
    origins.add(origin);
  }
  return origins;
}

export interface DaemonOptions {
  port: number;
  host: string;
  /** Configured API token (null = open mode). Resolved by the CLI. */
  apiToken?: string | null;
  /** Operator opted into open remote access. */
  allowUnauthenticated?: boolean;
  /**
   * The bind host the REST auth pipeline reasons about, independent of the
   * actual TCP listen host. Defaults to `host`. Lets tests simulate a
   * non-loopback bind (open-mode override / target-guard rows) without
   * actually binding a public interface.
   */
  restBindHost?: string;
  /**
   * Exact browser origins allowed on the MCP transport. Defaults to
   * `WIGOLO_SERVE_ALLOWED_ORIGINS`. Only honoured when an API token is set.
   */
  allowedOrigins?: string[];
}

export class DaemonHttpServer {
  private httpServer: HttpServer | null = null;
  private subsystems: Subsystems | null = null;
  private startedAt: number = 0;
  private stopped = false;
  private releaseLoopbackTargets: (() => void) | undefined;
  private sessions = new Map<string, { transport: StreamableHTTPServerTransport; server: Server }>();
  private sseSessions = new Map<string, { transport: SSEServerTransport; server: Server }>();
  private readonly port: number;
  private readonly host: string;
  private readonly apiToken: string | null;
  private readonly allowUnauthenticated: boolean;
  private readonly restBindHost: string;
  private readonly allowedOrigins: Set<string>;
  private restRouter: RestRouter | null = null;
  private restRouterPromise: Promise<RestRouter> | null = null;

  constructor(options: DaemonOptions) {
    this.port = options.port;
    this.host = options.host;
    // The CLI resolves the token; fall back to env resolution so direct
    // DaemonHttpServer construction (tests, embedders) still honors it.
    this.apiToken = options.apiToken !== undefined ? options.apiToken : resolveApiToken();
    this.allowUnauthenticated = options.allowUnauthenticated ?? false;
    this.restBindHost = options.restBindHost ?? options.host;
    this.allowedOrigins = options.allowedOrigins !== undefined
      ? parseAllowedOrigins(options.allowedOrigins.join(','))
      : parseAllowedOrigins(process.env.WIGOLO_SERVE_ALLOWED_ORIGINS);
  }

  /**
   * Lazily construct the REST router on first matching request. Nothing under
   * `rest/` (including ajv) loads at boot, in stdio mode, or for /mcp-only use.
   */
  private async getRestRouter(): Promise<RestRouter> {
    if (this.restRouter) return this.restRouter;
    if (!this.restRouterPromise) {
      this.restRouterPromise = (async () => {
        const { RestRouter } = await import('./rest/router.js');
        const router = new RestRouter({
          subsystems: this.subsystems!,
          bindHost: this.restBindHost,
          token: this.apiToken,
          allowUnauthenticated: this.allowUnauthenticated,
        });
        this.restRouter = router;
        return router;
      })();
    }
    return this.restRouterPromise;
  }

  /**
   * Gate the MCP transport routes (/mcp, /sse, /messages). Returns true when the
   * request was rejected (a response was written). A browser `Origin` is
   * rejected unless a token is configured and the origin is listed exactly in
   * `WIGOLO_SERVE_ALLOWED_ORIGINS`; even then the bearer token below must match.
   * In token mode the bearer token authorizes remote MCP clients, so Host is not
   * restricted. In open mode, the loopback Host allowlist blocks DNS rebinding.
   */
  private mcpTransportRejected(req: IncomingMessage, res: ServerResponse): boolean {
    const origin = req.headers.origin;
    const originAllowed = origin !== undefined && !!this.apiToken && this.allowedOrigins.has(origin);
    if (origin !== undefined && !originAllowed) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: false,
        error: 'Forbidden: browser origin not allowed',
        error_reason: 'origin_not_allowed',
        hint: 'Browser-origin requests are refused on the MCP transport unless an API token is set and the origin is listed in WIGOLO_SERVE_ALLOWED_ORIGINS.',
      }));
      return true;
    }
    if (this.apiToken) {
      const auth = req.headers.authorization ?? '';
      const provided = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length).trim() : null;
      if (tokenMatches(this.apiToken, provided)) return false;
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: false,
        error: 'Missing or invalid bearer token',
        error_reason: 'unauthorized',
        hint: 'Provide a valid "Authorization: Bearer <token>" header (set via WIGOLO_API_TOKEN).',
      }));
      return true;
    }
    if (this.isAllowedHost(req.headers.host)) return false;
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: false,
      error: 'Forbidden: host not allowed',
      error_reason: 'host_not_allowed',
      hint: 'Request Host is not on the loopback allowlist.',
    }));
    return true;
  }

  async start(): Promise<string> {
    this.startedAt = Date.now();
    this.stopped = false;
    if (!isLoopbackBind(this.host) || !isLoopbackBind(this.restBindHost)) {
      this.releaseLoopbackTargets = refuseLoopbackTargets();
    }

    try {
      this.subsystems = await initSubsystems();
    } catch (err) {
      this.releaseLoopbackTargets?.();
      this.releaseLoopbackTargets = undefined;
      log.error('Failed to initialize subsystems', { error: String(err) });
      throw err;
    }

    // Admin control routes (breaker reset) are gated by a random bearer token
    // written owner-only to disk at start. doctor --fix reads it back to
    // authenticate. A fresh token per process invalidates any leaked prior one.
    try {
      ensureAdminToken(getConfig().dataDir);
    } catch (err) {
      log.warn('Failed to write daemon admin token', { error: String(err) });
    }

    if (this.allowedOrigins.size > 0 && !this.apiToken) {
      log.warn('WIGOLO_SERVE_ALLOWED_ORIGINS is ignored because no API token is configured (set WIGOLO_API_TOKEN or WIGOLO_API_TOKEN_FILE)');
    }

    this.subsystems.bootstrapSearxng().catch((err) => {
      log.warn('SearXNG bootstrap failed in daemon mode', { error: String(err) });
    });

    this.httpServer = createServer((req, res) => {
      this.handleRequest(req, res).catch((err) => {
        log.error('Unhandled request error', { error: String(err) });
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Internal server error' }));
        }
      });
    });

    // Slow-loris guards (env-overridable). See DEFAULT_*_TIMEOUT_MS above.
    this.httpServer.requestTimeout = envTimeoutMs('WIGOLO_SERVE_REQUEST_TIMEOUT_MS', DEFAULT_REQUEST_TIMEOUT_MS);
    this.httpServer.headersTimeout = envTimeoutMs('WIGOLO_SERVE_HEADERS_TIMEOUT_MS', DEFAULT_HEADERS_TIMEOUT_MS);

    return new Promise<string>((resolve, reject) => {
      this.httpServer!.on('error', (err) => {
        log.error('HTTP server error', { error: String(err) });
        reject(err);
      });

      this.httpServer!.listen(this.port, this.host, () => {
        const addr = this.httpServer!.address();
        let resolvedPort = this.port;
        if (addr && typeof addr === 'object') {
          resolvedPort = addr.port;
        }
        const url = `http://${this.host}:${resolvedPort}`;
        log.info('Daemon HTTP server started', { url });
        resolve(url);
      });
    }).catch((err: unknown) => {
      this.releaseLoopbackTargets?.();
      this.releaseLoopbackTargets = undefined;
      throw err;
    });
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const pathname = url.pathname;
    const method = req.method ?? 'GET';

    if (pathname === '/health' && method === 'GET') {
      return this.handleHealthRequest(res);
    }

    // REST surface — lazily loaded so rest/ + ajv never touch the boot / stdio
    // path. Delegated by prefix; the router owns method gating + auth.
    if (
      pathname.startsWith('/v1/') ||
      pathname === '/openapi.json' ||
      pathname === '/compat/firecrawl' ||
      pathname.startsWith('/compat/firecrawl/')
    ) {
      const router = await this.getRestRouter();
      return router.handle(req, res);
    }

    if (pathname === '/mcp' && method === 'POST') {
      if (this.mcpTransportRejected(req, res)) return;
      return this.handleStreamableHttpRequest(req, res);
    }

    if (pathname === '/mcp' && method === 'GET') {
      if (this.mcpTransportRejected(req, res)) return;
      return this.handleStreamableHttpGet(req, res);
    }

    if (pathname === '/mcp' && method === 'DELETE') {
      if (this.mcpTransportRejected(req, res)) return;
      return this.handleStreamableHttpDelete(req, res);
    }

    if (pathname === '/sse' && method === 'GET') {
      if (this.mcpTransportRejected(req, res)) return;
      return this.handleSseRequest(req, res);
    }

    if (pathname === '/messages' && method === 'POST') {
      if (this.mcpTransportRejected(req, res)) return;
      const sessionId = url.searchParams.get('sessionId');
      return this.handleSseMessageRequest(req, res, sessionId);
    }

    if (pathname === '/admin/reset-breakers' && method === 'POST') {
      return this.handleAdminResetBreakers(req, res);
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  }

  private handleHealthRequest(res: ServerResponse): void {
    try {
      const browserPool = this.subsystems?.browserPool ?? null;
      const report = probeHealth({
        backendStatus: this.subsystems?.backendStatus ?? null,
        browserPool,
        startedAt: this.startedAt,
        searxngConfigured: searxngConfigured(getConfig()),
        // #673: pool presence does not prove an engine is installed. The probe is
        // a single `existsSync` per engine, and it runs only when a pool exists.
        // The value is not cached, so a lazy install shows up in the next
        // `/health` response. Probe every engine browser work needs (#694): the
        // pool's configured types plus Chromium, which the acquisition gate
        // checks before the pool launches.
        browserInstalled: browserPool ? browserReadyForWork(browserPool.getConfiguredTypes()) : undefined,
      });

      const statusCode = report.status === 'down' ? 503 : 200;
      res.writeHead(statusCode, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(report));
    } catch (err) {
      log.error('Health check failed', { error: String(err) });
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'down', error: String(err) }));
    }
  }

  /**
   * Whether the request's Host header is on the allowlist: `localhost`,
   * `127.0.0.1`, `[::1]`, or the daemon's configured host. Rejecting other
   * Hosts blocks DNS-rebinding: a browser resolving an attacker domain to
   * 127.0.0.1 sends the attacker's Host, not a loopback one.
   */
  private isAllowedHost(hostHeader: string | undefined): boolean {
    if (!hostHeader) return false;
    // Strip the :port suffix — but keep IPv6 brackets intact.
    const host = hostHeader.startsWith('[')
      ? hostHeader.slice(0, hostHeader.indexOf(']') + 1)
      : hostHeader.split(':')[0];
    const allow = new Set(['localhost', '127.0.0.1', '[::1]', '::1', this.host]);
    return allow.has(host);
  }

  /**
   * Reset all search-engine circuit breakers. Privileged control route:
   *   1. Host allowlist (DNS-rebinding guard) — non-allowlisted → 403.
   *   2. No `Origin` header allowed (browsers always set it; a CLI never does)
   *      → 403. Runs before the token check so a browser page can't probe the
   *      token's validity.
   *   3. `Authorization: Bearer <token>` must match the on-disk admin token —
   *      missing/wrong → 401.
   * Loopback source IP is deliberately NOT trusted (cloudflared delivers remote
   * requests from 127.0.0.1).
   */
  private handleAdminResetBreakers(req: IncomingMessage, res: ServerResponse): void {
    const deny = (code: number, message: string): void => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: message }));
    };

    if (!this.isAllowedHost(req.headers.host)) {
      return deny(403, 'Forbidden: host not allowed');
    }
    if (req.headers.origin !== undefined) {
      return deny(403, 'Forbidden: browser origin not allowed on admin route');
    }

    const auth = req.headers.authorization ?? '';
    const provided = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length).trim() : null;
    const expected = readAdminToken(getConfig().dataDir);
    if (!tokenMatches(expected, provided)) {
      return deny(401, 'Unauthorized');
    }

    resetBreakers();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ reset: true, breakers: listEngineRecords() }));
  }

  private async handleStreamableHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.subsystems) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Server not ready' }));
      return;
    }

    try {
      const body = await readJsonBodyCapped(req, mcpBodyCap());
      const sessionId = req.headers['mcp-session-id'] as string | undefined;

      if (sessionId && this.sessions.has(sessionId)) {
        const session = this.sessions.get(sessionId)!;
        await session.transport.handleRequest(req, res, body);
        return;
      }

      if (!sessionId && isInitializeRequest(body)) {
        const transport = new StreamableHTTPServerTransport({
          maxRequestBodySize: mcpBodyCap(),
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (newSessionId: string) => {
            log.debug('StreamableHTTP session initialized', { sessionId: newSessionId });
            this.sessions.set(newSessionId, { transport, server });
          },
        });

        transport.onclose = () => {
          const sid = transport.sessionId;
          if (sid && this.sessions.has(sid)) {
            log.debug('StreamableHTTP session closed', { sessionId: sid });
            this.sessions.delete(sid);
          }
        };

        const server = createMcpServer(this.subsystems);
        await server.connect(transport);
        await transport.handleRequest(req, res, body);
        return;
      }

      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Bad Request: No valid session ID provided' },
        id: null,
      }));
    } catch (err) {
      log.error('StreamableHTTP request failed', { error: String(err) });
      if (!res.headersSent) {
        res.writeHead(err instanceof BodyTooLargeError ? 413 : 500, {
          'Content-Type': 'application/json',
          ...(err instanceof BodyTooLargeError ? { Connection: 'close' } : {}),
        });
        res.end(JSON.stringify({ error: String(err) }));
      }
    }
  }

  private async handleStreamableHttpGet(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const sessionId = req.headers['mcp-session-id'] as string | undefined;
    if (!sessionId || !this.sessions.has(sessionId)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid or missing session ID' }));
      return;
    }
    const session = this.sessions.get(sessionId)!;
    await session.transport.handleRequest(req, res);
  }

  private async handleStreamableHttpDelete(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const sessionId = req.headers['mcp-session-id'] as string | undefined;
    if (!sessionId || !this.sessions.has(sessionId)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid or missing session ID' }));
      return;
    }
    const session = this.sessions.get(sessionId)!;
    await session.transport.handleRequest(req, res);
  }

  private async handleSseRequest(_req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.subsystems) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Server not ready' }));
      return;
    }

    try {
      const transport = new SSEServerTransport('/messages', res);
      const server = createMcpServer(this.subsystems);

      await server.connect(transport);

      const sessionId = transport.sessionId;
      this.sseSessions.set(sessionId, { transport, server });

      res.on('close', () => {
        this.sseSessions.delete(sessionId);
        log.debug('SSE session closed', { sessionId });
      });

      log.debug('SSE session started', { sessionId });
    } catch (err) {
      log.error('SSE connection failed', { error: String(err) });
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: String(err) }));
      }
    }
  }

  private async handleSseMessageRequest(
    req: IncomingMessage,
    res: ServerResponse,
    sessionId: string | null,
  ): Promise<void> {
    if (!sessionId || !this.sseSessions.has(sessionId)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid or missing sessionId query parameter' }));
      return;
    }

    try {
      const session = this.sseSessions.get(sessionId)!;
      const body = await readJsonBodyCapped(req, mcpBodyCap());
      await session.transport.handlePostMessage(req, res, body);
    } catch (err) {
      log.error('SSE message handling failed', { error: String(err) });
      if (!res.headersSent) {
        const status = err instanceof BodyTooLargeError ? 413 : err instanceof SyntaxError ? 400 : 500;
        res.writeHead(status, {
          'Content-Type': 'application/json',
          ...(err instanceof BodyTooLargeError ? { Connection: 'close' } : {}),
        });
        res.end(JSON.stringify({ error: String(err) }));
      }
    }
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;

    log.info('Stopping daemon HTTP server');

    for (const [id, session] of this.sessions) {
      try {
        await session.transport.close();
      } catch {
        log.debug('StreamableHTTP transport close failed', { sessionId: id });
      }
    }
    this.sessions.clear();

    for (const [id, session] of this.sseSessions) {
      try {
        await session.transport.close();
      } catch {
        log.debug('SSE transport close failed', { sessionId: id });
      }
    }
    this.sseSessions.clear();

    if (this.subsystems) {
      try {
        await this.subsystems.shutdown();
      } catch (err) {
        log.error('Subsystems shutdown failed', { error: String(err) });
      }
      this.subsystems = null;
    }

    if (this.httpServer) {
      await new Promise<void>((resolve) => {
        this.httpServer!.close(() => resolve());
      });
      this.httpServer = null;
    }
    this.releaseLoopbackTargets?.();
    this.releaseLoopbackTargets = undefined;
  }
}
