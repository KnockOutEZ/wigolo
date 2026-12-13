export interface RefereeTask {
  id: string;
  /** CLI arguments for the build under test; `--json` is appended by the runner. */
  args: (ctx: { baseUrl: string }) => string[];
  /** The page under test. When given, the referee probes it directly to tell a dead URL from a bad read. */
  url?: (ctx: { baseUrl: string }) => string;
  /**
   * 2-3 strings a correct read must contain, and the one string that marks a block or consent page. Used by scorers.
   * Write them as the text a reader sees on the page, never as markdown: `sold by lottery`, not `sold by _lottery_`.
   */
  expected?: { contains: string[]; blockMarker: string };
  /** The known short answer, for scorers that look for it in search results. */
  answer?: string;
  /**
   * The page is known to challenge automated clients (a bot check or interstitial). An honest failure here is reported
   * apart from real defects; claiming success on the challenge page is still wrong-as-success.
   */
  challenge?: boolean;
}

/** Turns a task's trace into an outcome label, then the labelled runs into numeric summary metrics. */
export interface Scorer {
  score(task: RefereeTask, trace: Trace, probe: { dead: boolean }): string | Promise<string>;
  summarize(scored: Array<{ outcome: string; durationMs: number; trace?: Trace }>): Record<string, number>;
  /** When true, every task must carry `expected` strings; checked at set load. */
  needsExpected?: boolean;
  /** An optional one-line note for a scored task, listed under Details in report.md. */
  detail?(task: RefereeTask, trace: Trace, outcome: string): string | undefined;
  /** The time `summarize` sees for a task; the child's wall time when absent or undefined. */
  timeMs?(trace: Trace): number | undefined;
  /** Method notes printed at the top of report.md. */
  notes?: string[];
}

export interface RefereeSet {
  name: string;
  /** Pages served from a local http server for the lifetime of the run, keyed by path. */
  fixtures?: Record<string, string | { status: number; body: string }>;
  scorer?: Scorer;
  tasks: RefereeTask[];
}

export interface Trace {
  taskId: string;
  args: string[];
  ok: boolean;
  exitCode: number | null;
  durationMs: number;
  /** Set when the referee's own probe found the URL dead (404/410/unresolvable). */
  dead?: boolean;
  startedAt: string;
  result: unknown;
  stderrTail: string;
  /** Set when the referee ended the task: it ran past its time limit, or its processes passed the memory cap. */
  killed?: 'timeout' | 'memory';
}

export interface Report {
  runId: string;
  set: string;
  date: string;
  version: string;
  build: string;
  machine: { os: string; arch: string; node: string; cpus: number };
  /** The scorer's method notes, printed at the top of report.md. */
  notes?: string[];
  /** Set when the server under test ended without being asked to; printed in its own section of report.md. */
  serverExit?: string;
  /** Scorer metrics (e.g. `fetch.correct`) sit beside the base counts so compare reads them like any other number. */
  summary: { total: number; passed: number; failed: number; durationMs: number } & Record<string, number>;
  tasks: Array<Pick<Trace, 'taskId' | 'ok' | 'exitCode' | 'durationMs' | 'killed'> & { outcome?: string; detail?: string }>;
}
