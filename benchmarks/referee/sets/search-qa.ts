import { readFileSync } from 'node:fs';
import { DATA_FILE, type QuestionFile } from './search-qa/sample.js';
import { searchQaScorer } from '../searchqa-score.js';
import type { RefereeSet } from '../types.js';

const data = JSON.parse(readFileSync(DATA_FILE, 'utf8')) as QuestionFile;

/** Single-fact questions with known short answers. Each task forces a fresh, uncached search. */
export const searchQa: RefereeSet = {
  name: 'search-qa',
  scorer: searchQaScorer,
  tasks: data.questions.map((q) => ({ id: q.id, args: () => ['search', q.question, '--force-refresh'], answer: q.answer })),
};
