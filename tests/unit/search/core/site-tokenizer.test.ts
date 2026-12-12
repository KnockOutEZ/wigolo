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

it.each([
  ['python-3-migration-guide', 0.75],
  ['Python_3_MigrationGuide', 0.75],
  ['Python/3/migration.guide', 1],
] as const)('counts ordinary words in %s but requires a standalone version digit', (snippet, expected) => {
  expect(siteCoverage('python 3 migration guide', '', snippet, '')).toBe(expected);
});

it.each([
  ['ERR_MODULE_NOT_FOUND', 'err_module_not_found', 'err module not found'],
  ['ERR-PATH-NOT-FOUND', 'err-path-not-found', 'err path not found'],
  ['EAI_AGAIN', 'eai_again', 'EAI_FAIL try again'],
  ['EAI_FAIL', 'EAI_FAIL', 'EAI_AGAIN fail'],
  ['ENOENT', 'enoent', 'ENOENTX'],
  ['EACCES', 'eacces', 'EACCESS'],
  ['EAI-AGAIN', 'eai-again', 'EAI-FAIL again'],
  ['ORA-00942', 'ora-00942', 'ORA-01031 00942'],
  ['ORA-01031', 'ORA-01031', 'ORA 01031'],
  ['SQLSTATE 42P01', 'SQLSTATE 42p01', 'SQLSTATE 42P010'],
  ['SQLSTATE 23505', 'SQLSTATE 23505', 'SQLSTATE 23505-1'],
  ['SQLSTATE-23505', 'sqlstate-23505', 'SQLSTATE 23505'],
  ['HTTP 404', 'HTTP 404', 'HTTP error-404'],
  ['HTTP 500', 'HTTP 500', 'HTTP 500.1'],
  ['E0502', 'e0502', 'E0502-extra'],
  ['E0382', 'E0382', 'E03820'],
  ['0x80070005', '0X80070005', 'win-0x80070005'],
  ['0x80072EE7', '0x80072ee7', '0x80072EE70'],
  ['3.12.0', '3.12.0', '3.12.0rc1'],
  ['3.12.0', '3.12.0.html', '3.12.0.rc1.html'],
  ['3.12.0', '3.12.0', '3.12.0.rc1'],
  ['3.12.0', '3.12.0', '3.12.0.dev1'],
  ['3.12.0', '3.12.0', '3.12.0.post1'],
  ['3.12.0', '3.12.0', '3.12.0a1'],
  ['3.12.0', '3.12.0', '3.12.0.b2'],
  ['3.12.0', '3.12.0', '3.12.0.alpha1'],
  ['3.12.0', '3.12.0', '3.12.0.beta.2'],
  ['3.12.0', '3.12.0', '3.12.0.pre1'],
  ['3.12.0', '3.12.0', '3.12.0.preview2'],
  ['3.12.0', '3.12.0', '3.12.0.final'],
  ['3.12.0', '3.12.0', '3.12.0.build.5'],
  ['3.12.0', '3.12.0', '3.12.0-rc.1'],
  ['3.12.0', '3.12.0', '3.12.0.1'],
  ['1.0.0', '1.0.0', '1.0.0+build.5'],
  ['2.0.0', '2.0.0', '2.0.0-beta.2'],
  ['3.12.0.rc1', '3.12.0.rc1', '3.12.0.rc2'],
  ['3.12.0.dev1', '3.12.0.dev1', '3.12.0 dev1'],
  ['3.12.0.post1', '3.12.0.post1', '3.12.0.post1.dev2'],
  ['1.0a1', '1.0a1', '1.0a1.post2'],
  ['1.0.0-rc.1', '1.0.0-rc.1', '1.0.0-rc.1+build.5'],
  ['v2.0.RC.1', 'v2.0.rc.1', 'v2.0.rc.10'],
  ['3.12.0', '3.12.0', '3.12.0-beta'],
  ['3.12.0', '3.12.0', '3.12'],
  ['3.12.0', '3.12.0', '3'],
  ['3.12.0rc1', '3.12.0RC1', '3.12.0 rc1'],
  ['3.12.0-beta', '3.12.0-BETA', '3.12.0 beta'],
  ['1.2.3-alpha.beta', '1.2.3-alpha.beta', '1.2.3-alpha.gamma'],
  ['node import', 'node+import', 'node+export'],
  ['1.2.3-rc.1', '1.2.3-RC.1', '1.2.3-rc.2'],
  ['1.2.3', '1.2.3', '1.2.3+build.7'],
  ['1.2.3+build.7', '1.2.3+build.7', '1.2.3+build.8'],
  ['3.12', '3.12', '3.12rc1'],
  ['2.3', '2.3', 'release-2.3'],
  ['v2', 'V2', 'api-v2'],
  ['v2.1', 'V2.1', 'v2.1.0'],
  ['v2.1.0rc1', 'V2.1.0RC1', 'v2.1.0rc2'],
  ['Python 3', 'Python 3', 'Python 3.11'],
  ['Vue 3', 'Vue 3', 'Vue v3'],
  ['Python3', 'python3', 'Python 3'],
  ['node18-guide', 'Node18-guide', 'node18 guide'],
  ['migration-guide', 'migration_guide', 'migration only'],
  ['migration_guide', 'migration_guide', 'migration guide'],
  ['MIGRATION-GUIDE', 'migration-guide', 'migration guide'],
  ['migration guide', 'migrationGuide', 'migrationGuidebook'],
  ['node import', 'node-import-package', 'node imports'],
  ['node import', 'node_import_package', 'node exporting'],
  ['module found', 'ERR_MODULE_NOT_FOUND', 'ERR_PACKAGE_NOT_FOUND'],
  ['dns fix', 'DNSFix', 'DNSFixed'],
])('requires complete coverage for %s so %s can rank ahead of %s', (query, hit, miss) => {
  expect(siteCoverage(query, hit, '', '')).toBe(1);
  expect(siteCoverage(query, '', miss, '')).toBeLessThan(1);
  expect(siteCoverage(query, '', '', `https://docs.example/${encodeURIComponent(hit)}/`)).toBe(1);
  expect(siteCoverage(query, '', '', `https://docs.example/${encodeURIComponent(miss)}/`)).toBeLessThan(1);
});
