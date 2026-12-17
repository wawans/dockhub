import { describe, expect, it } from 'vitest';
import { DEFAULT_APP_PORT, toAppPort } from './ports';

describe('toAppPort', () => {
  it('keeps valid ports', () => {
    expect(toAppPort('3000')).toBe(3000);
    expect(toAppPort(' 8000 ')).toBe(8000);
    expect(toAppPort(1)).toBe(1);
    expect(toAppPort('65535')).toBe(65535);
  });

  it('falls back to the default for empty or invalid input', () => {
    for (const bad of ['', '   ', 'abc', '0', '-1', '65536', '80.5', null, undefined]) {
      expect(toAppPort(bad)).toBe(DEFAULT_APP_PORT);
    }
  });
});
