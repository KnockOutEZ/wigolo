import type { TestProject } from 'vitest/node';
import { sanitizedChildEnv } from '../../src/util/child-env.js';

declare module 'vitest' {
  interface ProvidedContext {
    browserEndpoint?: string;
  }
}

// Windows process exit under load can outlast a test hook. The runner owns
// the process, while each launch still gets an isolated client and contexts.
export default async function setup(project: TestProject) {
  const suites = [
    'browser-actions',
    'fetch/browser-pool',
    'fetch/no-lightpanda',
    'fetch/playwright-tier',
    'fetch/spa-settle-corpus',
  ];
  const files = project.vitest.state.getPaths();
  if (!files.some(file => suites.some(name => file.endsWith(`/tests/integration/${name}.test.ts`)))) return;

  const { detectPlaywrightInstall } = await import('../../src/fetch/playwright-tier.js');
  if (!(await detectPlaywrightInstall()).installed) return;

  const { chromium } = await import('playwright');
  const server = await chromium.launchServer({
    host: '127.0.0.1',
    headless: true,
    env: sanitizedChildEnv({ stripProxy: true }),
  });
  project.provide('browserEndpoint', server.wsEndpoint());
  return () => server.close();
}
