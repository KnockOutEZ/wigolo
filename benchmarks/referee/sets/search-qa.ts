import { readFileSync } from 'node:fs';
import { DATA_FILE, type QuestionFile } from './search-qa/sample.js';
import type { RefereeSet } from '../types.js';

const data = JSON.parse(readFileSync(DATA_FILE, 'utf8')) as QuestionFile;

/** Single-fact questions with known short answers. Scoring is separate; this set only enumerates the searches. */
export const searchQa: RefereeSet = {
  name: 'search-qa',
  tasks: data.questions.map((q) => ({ id: q.id, args: () => ['search', q.question] })),
};
