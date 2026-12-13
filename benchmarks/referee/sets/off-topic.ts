import { offTopicScorer } from '../offtopic-score.js';
import type { RefereeSet } from '../types.js';

/**
 * Developer searches across four kinds: library APIs, error strings, release notes, version comparisons. Then
 * mixed-topic questions (#966): a named subject or a capitalized task phrase beside generic words that shopping pages
 * repeat, the shape where a single answering engine returns commercial pages.
 */
const QUERIES: Array<[id: string, query: string]> = [
  ['api-react-useeffect-cleanup', 'react useEffect cleanup function'],
  ['api-tokio-spawn-blocking', 'rust tokio spawn_blocking vs spawn'],
  ['api-asyncio-gather', 'python asyncio gather return_exceptions'],
  ['api-go-context-timeout', 'go context.WithTimeout cancel function'],
  ['api-java-completablefuture', 'java CompletableFuture thenCompose vs thenApply'],
  ['api-ts-satisfies', 'typescript satisfies operator example'],
  ['api-sqlalchemy-scalars', 'sqlalchemy 2.0 session.execute select scalars'],
  ['api-git-rebase-onto', 'git rebase --onto example'],
  ['api-postgres-jsonb-set', 'postgres jsonb_set nested key'],
  ['api-pandas-merge-indicator', 'pandas merge indicator parameter'],
  ['err-js-undefined-map', `TypeError: Cannot read properties of undefined (reading 'map')`],
  ['err-py-distutils', `ModuleNotFoundError: No module named 'distutils'`],
  ['err-rust-e0502', 'error[E0502]: cannot borrow `self` as mutable because it is also borrowed as immutable'],
  ['err-git-unrelated-histories', '"fatal: refusing to merge unrelated histories"'],
  ['err-node-eaddrinuse', 'Error: listen EADDRINUSE: address already in use :::3000'],
  ['err-java-heap-space', '"java.lang.OutOfMemoryError: Java heap space" gradle'],
  ['err-postgres-schema-public', 'ERROR: permission denied for schema public'],
  ['err-npm-eresolve', 'npm ERR! code ERESOLVE unable to resolve dependency tree'],
  ['err-ld-lssl', '/usr/bin/ld: cannot find -lssl'],
  ['err-go-nil-pointer', 'panic: runtime error: invalid memory address or nil pointer dereference'],
  ['rel-postgres-17', 'postgres 17 release notes'],
  ['rel-node-22', 'node.js 22 release notes'],
  ['rel-typescript-5-5', 'typescript 5.5 release notes'],
  ['rel-django-5-0', 'django 5.0 release notes'],
  ['rel-go-1-22', 'go 1.22 release notes loop variable'],
  ['ver-python-3-12-3-13', 'python 3.12 vs 3.13 performance'],
  ['ver-react-18-19', 'react 18 vs 19 breaking changes'],
  ['ver-java-17-21', 'java 17 vs 21 virtual threads'],
  ['ver-vue-2-3', 'vue 2 vs vue 3 composition api'],
  ['ver-eslint-8-9', 'eslint 8 vs 9 flat config migration'],
  ['mix-cloud-storage-backups', 'How does Cloud Storage work for encrypted backups?'],
  ['mix-windows-installation-python', 'Windows Installation guide for python packages'],
  ['mix-screen-repair-displays', 'How does Screen Repair work for cracked phone displays?'],
  ['mix-home-loan-income-tax', 'How does Home Loan interest affect income tax?'],
  ['mix-naqvi-birthplace', 'In which city and country was Yasir Naqvi, a Canadian politician, born?'],
  ['mix-motavita-founding', 'In which year was the municipality of Motavita, Boyacá, Colombia, founded?'],
  ['mix-van-der-waals-biography', 'What is the latest biography of Johannes Diderik van der Waals?'],
];

/** Live searches: is junk ever returned as a successful result set? Each task forces a fresh, uncached search. */
export const offTopic: RefereeSet = {
  name: 'off-topic',
  scorer: offTopicScorer,
  tasks: QUERIES.map(([id, query]) => ({ id: `ot-${id}`, args: () => ['search', query, '--force-refresh'] })),
};
