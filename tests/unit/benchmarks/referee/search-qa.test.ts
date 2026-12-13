import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { COUNT, DATA_FILE, mulberry32, parseCsv, sample, type QuestionFile } from '../../../../benchmarks/referee/sets/search-qa/sample.js';
import { SETS } from '../../../../benchmarks/referee/sets/index.js';

const row = (n: number, answer = `a${n}`): string => `"{'topic': 'T${n % 3}', 'urls': ['x']}","Question number ${n}, with a comma?",${answer}`;
const fixture = (n: number): string => ['metadata,problem,answer', ...Array.from({ length: n }, (_, i) => row(i))].join('\n');

describe('parseCsv', () => {
  it('keeps commas, newlines and doubled quotes inside quoted fields', () => {
    expect(parseCsv('a,b\r\n"x,1","line1\nline2 ""q"""\n')).toEqual([['a', 'b'], ['x,1', 'line1\nline2 "q"']]);
  });
});

describe('sample', () => {
  it('is reproducible for one seed and differs for another, so a rerun can be trusted and a change is visible', () => {
    const csv = fixture(60);
    expect(sample(csv, 1, 10)).toEqual(sample(csv, 1, 10));
    expect(sample(csv, 1, 10).questions.map((q) => q.question)).not.toEqual(sample(csv, 2, 10).questions.map((q) => q.question));
  });

  it('drops answers that are not short single facts and reads the topic', () => {
    const csv = ['metadata,problem,answer', row(1, 'one two three four five six'), row(2, ''), row(3, 'Paris')].join('\n');
    const out = sample(csv, 1, 1);
    expect(out.questions).toEqual([{ id: 'q001', question: 'Question number 3, with a comma?', answer: 'Paris', topic: 'T0' }]);
  });

  it('never emits an excluded row, whatever the seed, and counts it', () => {
    const csv = fixture(12);
    const key = createHash('sha256').update('Question number 3, with a comma?').digest('hex');
    for (const seed of [1, 2, 3]) {
      const out = sample(csv, seed, 11, { [key]: 'ambiguous answer' });
      expect(out.questions.map((q) => q.question)).not.toContain('Question number 3, with a comma?');
      expect(out.excluded).toBe(1);
    }
  });

  it('fails loudly when too few rows qualify', () => {
    expect(() => sample(fixture(5), 1, 10)).toThrow(/eligible/);
  });

  it('mulberry32 is deterministic and stays in [0,1)', () => {
    const a = mulberry32(5); const b = mulberry32(5);
    const xs = Array.from({ length: 50 }, () => a());
    expect(xs).toEqual(Array.from({ length: 50 }, () => b()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
  });
});

describe('search-qa set', () => {
  it('loads through the referee registry as 100 tasks with unique runner-safe ids', () => {
    const set = SETS['search-qa'];
    expect(set.tasks).toHaveLength(COUNT);
    const ids = set.tasks.map((t) => t.id);
    expect(new Set(ids).size).toBe(COUNT);
    expect(ids.every((id) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id))).toBe(true);
  });

  it('turns each question into a search call', () => {
    const data = JSON.parse(readFileSync(DATA_FILE, 'utf8')) as QuestionFile;
    expect(SETS['search-qa'].tasks[0].args({ baseUrl: '' })).toEqual(['search', data.questions[0].question, '--force-refresh']);
  });
});
