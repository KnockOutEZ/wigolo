import { expect, it } from 'vitest';
import { capPerSite } from '../../../../src/search/core/site-cap.js';

function displaces(query: string, title: string, snippet = '') {
  const pages = ['a', 'a', 'a', 'b'].map((site, i) => ({
    url: 'https://' + site + '.example/' + i,
    title: i === 3 ? title : '',
    snippet: i === 3 ? snippet : '',
  }));
  return capPerSite(pages, 2, [query])[2] === pages[3];
}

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
  ['3.12.0', '3.12.0', '3.12.0.html'],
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
  ['node import', 'node import', 'node+import'],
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
  ['migration-guide', 'migration-guide', 'migration_guide'],
  ['migration_guide', 'migration_guide', 'migration guide'],
  ['migration guide', 'migration guide', 'migrationGuide'],
  ['node import', 'node import', 'node-import-package'],
  ['node import', 'node import', 'node_import_package'],
  ['module found', 'module found', 'ERR_MODULE_NOT_FOUND'],
  ['dns fix', 'DNS FIX', 'DNSFix'],
  ['(Ｒ) programming?', '“r” PROGRAMMING.', 'C programming'],
  ['the fix', 'fix\tthe', 'fix'],
  ['1!3.12.0', '1!3.12.0', '3.12.0'],
  ['ENOENT', 'enoent', 'ENOENT_EXTRA'],
  ['eai-again', 'EAI-AGAIN', 'eai-fail try again'],
  ['node/import', 'node/import', 'node import'],
  ['guide', 'guide', 'guides'],
  ['東京', '東京', '東京都'],
])('requires every whole token of %s so only %s can displace a page, never %s', (query, hit, miss) => {
  expect(displaces(query, hit)).toBe(true);
  expect(displaces(query, '', miss)).toBe(false);
});

it('combines title and snippet evidence but a URL alone cannot justify displacement', () => {
  expect(displaces('example guide', 'Guide', 'example')).toBe(true);
  expect(displaces('example guide', 'Guide')).toBe(false);
  expect(displaces('... ?', 'Guide')).toBe(false);
});
