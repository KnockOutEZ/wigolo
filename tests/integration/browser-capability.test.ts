import { expect, it } from 'vitest';
import { browserSkipReason } from './browser-capability.js';

it('recognizes a missing headless executable even when the full engine exists', () => {
  expect(browserSkipReason(new Error("Executable doesn't exist at /missing")))
    .toBe('Headless browser engine is not installed');
});

it.each(['EPERM', 'EACCES'])('reports %s when the local browser server cannot listen', code => {
  const error = Object.assign(new Error('listen failed'), { code, syscall: 'listen' });
  expect(browserSkipReason(error)).toContain(code);
  expect(browserSkipReason(new Error(`listen ${code} 127.0.0.1`))).toContain(code);
});

it('keeps unexpected launch and executable permission failures visible', () => {
  for (const error of [new Error('browser crashed'), Object.assign(new Error('spawn failed'), {
    code: 'EACCES', syscall: 'spawn',
  })]) {
    expect(() => browserSkipReason(error)).toThrow(error);
  }
});
