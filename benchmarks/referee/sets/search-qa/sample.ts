import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SEED = 741;
export const COUNT = 100;
export const MAX_ANSWER_WORDS = 5;
export const FILTER = `non-empty question and answer; answer at most ${MAX_ANSWER_WORDS} words`;

export interface Question { id: string; question: string; answer: string; topic: string }
export interface QuestionFile { seed: number; count: number; filter: string; excluded: number; sourceSha256: string; questions: Question[] }

/** Rows removed before sampling, keyed by sha256 of the trimmed question text (stable across resamples, unlike ids). */
export const EXCLUDED: Record<string, string> = {
  '85cef7770302a147715fc1ca70ec0977a2e4ff86584f14cad6ba5754a3a1b78d': 'ambiguous answer',
  '561827e4321d86eab602307fe3f8635e87479addeaee506df85c7cd594c9d394': 'sensitive personal case',
};
const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

/** RFC 4180 style: quoted fields may hold commas, newlines and doubled quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The metadata column is a Python-style dict literal; only the topic is read, as text. */
function topicOf(metadata: string): string {
  return /'topic':\s*'([^']*)'/.exec(metadata)?.[1] ?? 'unknown';
}

export function sample(csvText: string, seed: number = SEED, count: number = COUNT, excludedRows: Record<string, string> = EXCLUDED): QuestionFile {
  const [header, ...rows] = parseCsv(csvText);
  const col = (name: string): number => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`missing column "${name}"`);
    return i;
  };
  const [m, p, a] = [col('metadata'), col('problem'), col('answer')];
  const candidates = rows
    .map((r) => ({ question: (r[p] ?? '').trim(), answer: (r[a] ?? '').trim(), topic: topicOf(r[m] ?? '') }))
    .filter((r) => r.question && r.answer && r.answer.split(/\s+/).length <= MAX_ANSWER_WORDS);
  const eligible = candidates.filter((r) => !(sha256(r.question) in excludedRows));
  if (eligible.length < count) throw new Error(`only ${eligible.length} eligible rows, need ${count}`);
  const rand = mulberry32(seed);
  for (let i = 0; i < count; i++) {
    const j = i + Math.floor(rand() * (eligible.length - i));
    [eligible[i], eligible[j]] = [eligible[j], eligible[i]];
  }
  return {
    seed,
    count,
    filter: FILTER,
    excluded: candidates.length - eligible.length,
    sourceSha256: sha256(csvText),
    questions: eligible.slice(0, count).map((r, i) => ({ id: `q${String(i + 1).padStart(3, '0')}`, ...r })),
  };
}

export const DATA_FILE = join(dirname(fileURLToPath(import.meta.url)), 'questions.json');
export const render = (f: QuestionFile): string => `${JSON.stringify(f, null, 2)}\n`;

async function load(src: string): Promise<string> {
  if (!/^https?:\/\//.test(src)) return readFileSync(src, 'utf8');
  const res = await fetch(src);
  if (!res.ok) throw new Error(`download failed: ${res.status}`);
  return res.text();
}

/** usage: tsx sample.ts <csv path | url> [--check]; --check compares against the committed file instead of writing it. */
async function main(): Promise<void> {
  const [src, flag] = process.argv.slice(2);
  if (!src) throw new Error('usage: tsx sample.ts <csv path | url> [--check]');
  const out = render(sample(await load(src)));
  if (flag === '--check') {
    if (out !== readFileSync(DATA_FILE, 'utf8')) throw new Error('re-sampling does not reproduce questions.json');
    process.stdout.write('questions.json reproduced exactly\n');
  } else writeFileSync(DATA_FILE, out);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e: Error) => { process.stderr.write(`${e.message}\n`); process.exit(1); });
}
