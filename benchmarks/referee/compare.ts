import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { METRICS, OFF_TOPIC_FALLBACK, offTopicOS, toleranceFor } from './gates.js';
import { offTopicScorer } from './offtopic-score.js';
import type { Report, Scorer } from './types.js';

/** Sets whose summary can be recounted from per-task outcomes alone, so reports with different task lists compare on the shared tasks. */
const RECOUNTABLE: Record<string, Scorer> = { 'off-topic': offTopicScorer };

export interface Row {
  metric: string;
  a?: number;
  b?: number;
  delta?: number;
  mark: 'regression' | 'within tolerance' | 'improvement' | '';
  gated: boolean;
}

export interface Comparison {
  rows: Row[];
  warnings: string[];
  /** True when a gated metric got worse by more than its tolerance, or is missing from one side. */
  failed: boolean;
}

export function loadReport(path: string): Report {
  const file = statSync(path).isDirectory() ? join(path, 'report.json') : path;
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
  const summary = (parsed as { summary?: unknown } | null)?.summary;
  if (typeof parsed !== 'object' || parsed === null || typeof summary !== 'object' || summary === null) {
    throw new Error(`${file} is not a referee report (no summary)`);
  }
  return parsed as Report;
}

function numbers(report: Report): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(report.summary ?? {})) {
    if (typeof v === 'number') out[`summary.${k}`] = v;
  }
  return out;
}

/** The report's summary counted over `ids` only: pass counts from each task, scorer counts from its outcome. */
function recount(report: Report, ids: Set<string>, scorer: Scorer): Report {
  const tasks = report.tasks.filter((t) => ids.has(t.taskId));
  const passed = tasks.filter((t) => t.ok).length;
  return {
    ...report,
    tasks,
    summary: {
      total: tasks.length,
      passed,
      failed: tasks.length - passed,
      durationMs: tasks.reduce((sum, t) => sum + t.durationMs, 0),
      ...scorer.summarize(tasks.map((t) => ({ outcome: t.outcome ?? '', durationMs: t.durationMs }))),
    },
  };
}

/** When one set ran different task lists (it grew), keep both reports to the tasks they share. */
function commonTasks(a: Report, b: Report, warnings: string[]): [Report, Report] {
  const scorer = a.set === b.set ? RECOUNTABLE[a.set] : undefined;
  if (!scorer || !Array.isArray(a.tasks) || !Array.isArray(b.tasks)) return [a, b];
  const ia = new Set(a.tasks.map((t) => t.taskId));
  const ib = new Set(b.tasks.map((t) => t.taskId));
  const shared = new Set([...ia].filter((id) => ib.has(id)));
  if (shared.size === ia.size && shared.size === ib.size) return [a, b];
  const only = (ids: Set<string>) => [...ids].filter((id) => !shared.has(id));
  warnings.push(`warning: the reports ran different tasks; comparing the ${shared.size} they share`
    + ` (only in A: ${only(ia).join(', ') || 'none'}; only in B: ${only(ib).join(', ') || 'none'})`);
  return [recount(a, shared, scorer), recount(b, shared, scorer)];
}

export function compareReports(left: Report, right: Report): Comparison {
  const warnings: string[] = [];
  const [a, b] = commonTasks(left, right, warnings);
  const na = numbers(a);
  const nb = numbers(b);
  const names = [...new Set([...Object.keys(METRICS), ...Object.keys(na), ...Object.keys(nb)])];
  if (a.set !== b.set) warnings.push(`warning: reports are from different sets ("${a.set}" vs "${b.set}")`);

  const offTopic = [a, b].filter((r) => r.set === 'off-topic');
  const os = offTopicOS(offTopic[0]?.machine?.os);
  const sharedOS = offTopic.every((r) => offTopicOS(r.machine?.os) === os) ? os : undefined;
  if (offTopic.length && !sharedOS) {
    warnings.push(`warning: unknown or different OS, using shared off-topic task tolerance of ${OFF_TOPIC_FALLBACK}`);
  }

  const rows = names.flatMap((metric): Row[] => {
    const rule = METRICS[metric];
    const x = na[metric];
    const y = nb[metric];
    if (x === undefined && y === undefined) return [];
    const tolerance = rule?.gate ? toleranceFor(rule.tolerance, a.set, b.set, sharedOS) : 'report-only';
    const gated = tolerance !== 'report-only';
    if (x === undefined || y === undefined) {
      return [{ metric, a: x, b: y, mark: gated ? 'regression' : '', gated }];
    }
    const delta = y - x;
    const worse = rule && (rule.direction === 'higher-better' ? delta < 0 : delta > 0);
    const better = rule && (rule.direction === 'higher-better' ? delta > 0 : delta < 0);
    if (worse && gated && Math.abs(delta) <= tolerance) {
      return [{ metric, a: x, b: y, delta, mark: 'within tolerance', gated }];
    }
    return [{ metric, a: x, b: y, delta, mark: worse ? 'regression' : better ? 'improvement' : '', gated }];
  });
  return { rows, warnings, failed: rows.some((r) => r.gated && r.mark === 'regression') };
}

export function formatTable(rows: Row[]): string {
  const cell = (n?: number) => (n === undefined ? 'missing' : String(n));
  const sign = (n?: number) => (n === undefined ? '-' : n > 0 ? `+${n}` : String(n));
  const body = rows.map((r) => [
    r.metric,
    cell(r.a),
    cell(r.b),
    sign(r.delta),
    r.mark === 'regression' ? (r.gated ? 'REGRESSION (gate)' : 'regression') : r.mark,
  ]);
  const table = [['metric', 'A', 'B', 'delta', 'mark'], ...body];
  const widths = table[0].map((_, i) => Math.max(...table.map((r) => r[i].length)));
  return table.map((r) => r.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd()).join('\n') + '\n';
}
