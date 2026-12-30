import { describe, expect, it } from 'vitest';
import { escapeHtml } from '../../utils/escapeHtml';
import { foldText } from '../../utils/foldText';
import { formatDateTime } from '../../utils/formatDateTime';
import { decodeJwtPayload } from '../../utils/jwt';
import { slugify } from '../../utils/slugify';

describe('escapeHtml', () => {
  it('escapes markup-significant characters', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    );
    expect(escapeHtml('plain text')).toBe('plain text');
  });
});

describe('foldText', () => {
  it('lowers case, drops accents and squeezes spaces', () => {
    expect(foldText('  Ação   DRAMÁTICA ')).toBe('acao dramatica');
    expect(foldText(null)).toBe('');
    expect(foldText(undefined)).toBe('');
    expect(foldText('João')).toBe('joao');
  });
});

describe('slugify', () => {
  it('reduces a title to a filesystem-safe slug', () => {
    expect(slugify('O Meu Livro! Capítulo 1')).toBe('o-meu-livro-capitulo-1');
    expect(slugify('  --A  B-- ')).toBe('a-b');
    expect(slugify('!!!')).toBe('story');
    expect(slugify('!!!', 'manuscript')).toBe('manuscript');
    expect(slugify('a'.repeat(80))).toHaveLength(60);
  });
});

describe('formatDateTime', () => {
  it('names the month, so no reader takes the day for the month', () => {
    const text = formatDateTime(new Date(2026, 9, 10, 20, 7, 25), 'en');
    expect(text).toContain('Oct');
    expect(text).toContain('2026');
    expect(text).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);
  });

  it('follows the language it is given, and the short style when asked', () => {
    expect(formatDateTime(new Date(2026, 9, 10, 20, 7), 'pt-BR')).toContain('out');
    expect(formatDateTime(new Date(2026, 9, 10, 20, 7), 'en', 'short')).toContain('10/10/26');
  });
});

describe('decodeJwtPayload', () => {
  const tokenWithPayload = (payload: unknown): string => {
    const segment = (value: string) =>
      Buffer.from(value, 'utf8')
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
    return `${segment(JSON.stringify({ alg: 'none' }))}.${segment(JSON.stringify(payload))}.sig`;
  };

  it('decodes a base64url payload without padding', () => {
    expect(decodeJwtPayload(tokenWithPayload({ exp: 123, userId: 'user-1' }))).toMatchObject({
      exp: 123,
      userId: 'user-1',
    });
  });

  it('rejects tokens that are not three parts or not JSON objects', () => {
    expect(decodeJwtPayload('not-a-token')).toBeNull();
    expect(decodeJwtPayload(tokenWithPayload(42))).toBeNull();
    expect(decodeJwtPayload('a..c')).toBeNull();
  });
});
