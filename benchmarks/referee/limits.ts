import { LIMITS } from './gates.js';
import type { Report } from './types.js';

export interface LimitRow {
  metric: string;
  value?: number;
  max: number;
  over: boolean;
}

/** Holds one report to its set's ceilings. A missing number counts as over: no time is not a fast time. */
export function checkLimits(report: Report): { rows: LimitRow[]; failed: boolean } {
  const summary = report.summary as Record<string, unknown>;
  const rows = Object.entries(LIMITS[report.set] ?? {}).map(([metric, { max }]): LimitRow => {
    const raw = summary[metric.replace(/^summary\./, '')];
    const value = typeof raw === 'number' ? raw : undefined;
    return { metric, value, max, over: value === undefined || value > max };
  });
  return { rows, failed: rows.some((r) => r.over) };
}

export function formatLimits(rows: LimitRow[]): string {
  const table = [
    ['metric', 'value', 'limit', 'mark'],
    ...rows.map((r) => [r.metric, r.value === undefined ? 'missing' : String(r.value), String(r.max), r.over ? 'OVER LIMIT' : 'ok']),
  ];
  const widths = table[0].map((_, i) => Math.max(...table.map((r) => r[i].length)));
  return table.map((r) => r.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd()).join('\n') + '\n';
}
