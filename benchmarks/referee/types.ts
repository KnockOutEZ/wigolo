export interface RefereeTask {
  id: string;
  /** CLI arguments for the build under test; `--json` is appended by the runner. */
  args: (ctx: { baseUrl: string }) => string[];
}

export interface RefereeSet {
  name: string;
  /** Pages served from a local http server for the lifetime of the run, keyed by path. */
  fixtures?: Record<string, string>;
  tasks: RefereeTask[];
}

export interface Trace {
  taskId: string;
  args: string[];
  ok: boolean;
  exitCode: number | null;
  durationMs: number;
  startedAt: string;
  result: unknown;
  stderrTail: string;
}

export interface Report {
  runId: string;
  set: string;
  date: string;
  version: string;
  build: string;
  machine: { os: string; arch: string; node: string; cpus: number };
  summary: { total: number; passed: number; failed: number; durationMs: number };
  tasks: Array<Pick<Trace, 'taskId' | 'ok' | 'exitCode' | 'durationMs'>>;
}
