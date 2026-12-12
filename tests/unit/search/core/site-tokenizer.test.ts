import { expect, it } from 'vitest';
import { siteCoverage } from '../../../../src/search/core/lexical-alignment.js';
import { siteDocumentForms } from '../../../../src/search/core/text-tokenizer.js';

it.each([
  ['Python-3-migration-guide', ['python-3-migration-guide', 'python', '3', 'migration', 'guide']],
  ['MIGRATION-GUIDE', ['migration-guide', 'migration', 'guide']],
  ['migration_guide', ['migration_guide', 'migration', 'guide']],
  ['HTTPServerGuide', ['httpserverguide', 'http', 'server', 'guide']],
  ['node/import.package', ['node/import.package', 'node', 'import', 'package']],
  ['ERR_MODULE_NOT_FOUND', ['err_module_not_found', 'err', 'module', 'not', 'found']],
  ['3.12', ['3.12']],
])('keeps both whole and constituent forms of %s so ordinary words remain searchable', (text, forms) => {
  expect(siteDocumentForms(text).all).toEqual(new Set(forms));
});

it.each([
  ['E0502', 'other-E0502'],
  ['err_module_not_found', 'err_module_not_found_extra'],
  ['3', '2.3'],
  ['3', '3.11'],
  ['3', 'python-2.3-migration'],
  ['3.12', '3.12.1'],
  ['ERR-MODULE-NOT-FOUND', 'ERR-PACKAGE-NOT-FOUND module'],
])('rejects partial code matches for %s so a different identifier cannot tie', (query, miss) => {
  expect(siteCoverage(query, '', miss, '')).toBe(0);
  expect(siteCoverage(query, '', '', `https://docs.example/${query}/`)).toBe(1);
});

it.each(['python-3-migration-guide', 'Python_3_MigrationGuide', 'Python/3/migration.guide'])(
  'counts every word in snippet %s so version digits can complete a match',
  (snippet) => expect(siteCoverage('python 3 migration guide', '', snippet, '')).toBe(1),
);
