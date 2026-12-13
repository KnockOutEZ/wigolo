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

it.each(['EPERM', 'EACCES'])('explains why a denied browser launch skips the suite (%s)', code => {
  const reason = `Cannot launch the headless browser engine (${code})`;
  for (const syscall of ['spawn', 'spawn /browser engine/chrome']) {
    expect(browserSkipReason(Object.assign(new Error('launch failed'), { code, syscall }))).toBe(reason);
    expect(browserSkipReason(new Error(`Failed to launch: Error: ${syscall} ${code}`))).toBe(reason);
  }
});

it('keeps crashes and unrelated permission failures visible', () => {
  for (const error of [new Error('browser crashed'), new Error('spawn EIO'), Object.assign(new Error('open failed'), {
    code: 'EACCES', syscall: 'open',
  })]) {
    expect(() => browserSkipReason(error)).toThrow(error);
  }
});
