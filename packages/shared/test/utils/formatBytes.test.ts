import { describe, expect, it } from 'vitest';
import { formatBytes } from '../../utils/formatBytes';

describe('formatBytes', () => {
  it('keeps bytes whole and climbs with one decimal', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(100 * 1024 * 1024)).toBe('100.0 MB');
    expect(formatBytes(2 * 1024 ** 3)).toBe('2.0 GB');
    expect(formatBytes(1500 * 1024 ** 3)).toBe('1500.0 GB');
  });
});
