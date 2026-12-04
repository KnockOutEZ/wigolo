import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { offTopicScorer, scoreOffTopic, answeringEngines } from '../../../../benchmarks/referee/offtopic-score.js';
import { runSet } from '../../../../benchmarks/referee/runner.js';
import { METRICS } from '../../../../benchmarks/referee/gates.js';
import { SETS } from '../../../../benchmarks/referee/sets/index.js';
import { isOffQuerySet } from '../../../../src/search/core/off-query.js';
import type { RefereeTask, Trace } from '../../../../benchmarks/referee/types.js';

const task: RefereeTask = { id: 't', args: () => ['search', 'rust tokio spawn_blocking vs spawn', '--force-refresh'] };
const trace = (result: unknown, exitCode: number | null = 0): Trace => ({
  taskId: 't', args: [], ok: exitCode === 0 && result !== null, exitCode, durationMs: 1, startedAt: '', result, stderrTail: '',
});
const hit = (title: string, url = 'https://example.com/x') => ({ title, url, snippet: '' });
const onTopic = [hit('Tokio spawn_blocking docs'), hit('spawn vs spawn_blocking in tokio'), hit('Rust async runtime')];
const junk = [hit('Cheap flights to Lisbon'), hit('Best pizza near me'), hit('Weather tomorrow'), hit('Celebrity news')];
const score = (t: Trace) => scoreOffTopic(task, t);

describe('off-topic scorer', () => {
  it('scores a returned set that shares words with the query as on-topic', () => {
    expect(score(trace({ results: onTopic, engines_used: ['duckduckgo'] }))).toBe('on_topic');
  });

  it('labels a set too small for the check as unjudged, never as on-topic', () => {
    // Two junk pages came back live for a compiler error query; the check cannot judge under three.
    const two = [hit('Error - Wikipedia'), hit('ERROR | meaning in the Cambridge Dictionary')];
    expect(score(trace({ results: two }))).toBe('unjudged');
  });

  it('scores junk returned as results as off-topic, because that is the failure the gate holds at zero', () => {
    expect(score(trace({ status: 'ok', results: junk, engines_used: ['bing'] }))).toBe('off_topic');
  });

  it('scores a set matched on one query word as off-topic, the same verdict the search itself reaches', () => {
    // Rust pages that never mention tokio or spawn are a one-keyword decoy; a
    // gate that calls them on-topic would pass the failure #788 describes.
    const decoy = [hit('Rust - Wikipedia', 'https://en.wikipedia.org/wiki/Rust'), hit('Rust (video game)', 'https://rust.facepunch.com/'), hit('Rust Programming Language', 'https://www.rust-lang.org/')];
    expect(score(trace({ results: decoy, engines_used: ['bing'] }))).toBe('off_topic');
    expect(isOffQuerySet('rust tokio spawn_blocking vs spawn', decoy.map((d) => ({ ...d, relevance_score: 0, engine: '' })))).toBe(true);
  });

  it('still judges returned results when the process exited non-zero: the caller got them', () => {
    expect(score(trace({ status: 'failed', results: junk }, 1))).toBe('off_topic');
  });

  it('scores an honest empty answer as no results, whether every engine was empty or failed', () => {
    expect(score(trace({ status: 'empty', results: [], engines_used: [] }))).toBe('no_results');
    expect(score(trace({ status: 'failed', reason: 'all_engines_failed', results: [] }, 1))).toBe('no_results');
  });

  it('scores a crash, timeout, non-JSON output or tool error as failed, so it is never mistaken for a clean zero', () => {
    expect(score(trace(null, 1))).toBe('failed');
    expect(score(trace(null, null))).toBe('failed');
    expect(score(trace({ results: [], error: 'boom' }, 1))).toBe('failed');
  });

  it('lists the engines that answered from engines_used and telemetry rows that kept results', () => {
    const r = { results: junk, engines_used: ['bing'], engine_telemetry: [
      { name: 'bing', dedup_kept: 3 }, { name: 'mojeek', dedup_kept: 1 }, { name: 'brave', dedup_kept: 0 },
    ] };
    expect(answeringEngines(trace(r))).toEqual(['bing', 'mojeek']);
    expect(offTopicScorer.detail?.(task, trace(r), 'off_topic')).toBe('"rust tokio spawn_blocking vs spawn" (engines: bing, mojeek)');
  });

  it('gives a detail line only for off-topic sets', () => {
    expect(offTopicScorer.detail?.(task, trace({ results: onTopic }), 'on_topic')).toBeUndefined();
  });

  it('summarizes the four counts', () => {
    const s = offTopicScorer.summarize(['off_topic', 'on_topic', 'on_topic', 'unjudged', 'no_results', 'failed'].map((outcome) => ({ outcome, durationMs: 1 })));
    expect(s).toEqual({ 'offtopic.offTopic': 1, 'offtopic.onTopic': 2, 'offtopic.unjudged': 1, 'offtopic.noResults': 1, 'offtopic.failed': 1 });
  });

  it('gates the off-topic count lower-better and leaves the others ungated', () => {
    expect(METRICS['summary.offtopic.offTopic']).toMatchObject({ direction: 'lower-better', gate: true, tolerance: { amount: 0 } });
    for (const k of ['onTopic', 'unjudged', 'noResults', 'failed']) expect(METRICS[`summary.offtopic.${k}`]?.gate).toBe(false);
  });
});

describe('off-topic set', () => {
  const set = SETS['off-topic'];

  it('has 30 searches with safe unique ids, each forcing a fresh search', () => {
    expect(set.scorer).toBe(offTopicScorer);
    expect(set.tasks).toHaveLength(30);
    expect(new Set(set.tasks.map((t) => t.id)).size).toBe(30);
    const queries = set.tasks.map((t) => t.args({ baseUrl: '' }));
    expect(new Set(queries.map((a) => a[1])).size).toBe(30);
    for (const t of set.tasks) expect(t.id).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
    for (const a of queries) expect(a[0] === 'search' && a.includes('--force-refresh')).toBe(true);
  });

  it('keeps the audit seed queries verbatim', () => {
    const queries = set.tasks.map((t) => t.args({ baseUrl: '' })[1]);
    for (const q of ['react useEffect cleanup function', 'rust tokio spawn_blocking vs spawn', 'postgres 17 release notes']) {
      expect(queries).toContain(q);
    }
  });

  it('runs through the runner without expected strings and lists each off-topic query with its engines in report.md', async () => {
    const root = mkdtempSync(join(tmpdir(), 'offtopic-'));
    try {
      const build = join(root, 'build');
      mkdirSync(build);
      writeFileSync(join(build, 'index.js'), `process.stdout.write(JSON.stringify({ status: 'ok', results: ${JSON.stringify(junk)}, engines_used: ['bing'] }));`);
      const small = { ...set, tasks: set.tasks.slice(0, 2) };
      const { runDir, report } = await runSet({ set: small, buildDir: build, runsDir: join(root, 'runs') });
      expect(report.summary['offtopic.offTopic']).toBe(2);
      const md = readFileSync(join(runDir, 'report.md'), 'utf8');
      const q = small.tasks[0].args({ baseUrl: '' })[1];
      expect(md).toContain(`${small.tasks[0].id}: "${q}" (engines: bing)`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
