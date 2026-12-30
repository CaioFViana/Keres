import { describe, expect, it } from 'vitest';
import {
  currencyExponent,
  formatMinorUnits,
  parseMajorUnits,
  priceToMinorUnits,
} from '../../utils/money';

describe('money in minor units', () => {
  it('knows the exponent per currency', () => {
    expect(currencyExponent('USD')).toBe(2);
    expect(currencyExponent('BRL')).toBe(2);
    expect(currencyExponent('JPY')).toBe(0);
    expect(currencyExponent('jpy')).toBe(0);
  });

  it('formats minor units as the major-unit string a provider expects', () => {
    expect(formatMinorUnits(2500, 'BRL')).toBe('25.00');
    expect(formatMinorUnits(5, 'USD')).toBe('0.05');
    // A ¥1000 tier is priced in yen in the contract, so it charges ¥1000 - not ¥10.
    expect(formatMinorUnits(1000, 'JPY')).toBe('1000');
  });

  it('parses a major-unit string back to the same minor units', () => {
    expect(parseMajorUnits('25.00', 'BRL')).toBe(2500);
    expect(parseMajorUnits('1000', 'JPY')).toBe(1000);
    expect(parseMajorUnits(undefined, 'USD')).toBe(0);
    expect(parseMajorUnits('-5', 'USD')).toBe(0);
    expect(parseMajorUnits('junk', 'USD')).toBe(0);
  });

  it('round-trips through format and parse', () => {
    for (const [cents, currency] of [
      [2500, 'BRL'],
      [1000, 'JPY'],
      [1, 'USD'],
    ] as const) {
      expect(parseMajorUnits(formatMinorUnits(cents, currency), currency)).toBe(cents);
    }
  });

  it('converts a Play-style price (whole units + nanos) to minor units', () => {
    expect(priceToMinorUnits('25', 0, 'BRL')).toBe(2500);
    expect(priceToMinorUnits('25', 500_000_000, 'BRL')).toBe(2550);
    expect(priceToMinorUnits('1000', 0, 'JPY')).toBe(1000);
    expect(priceToMinorUnits('junk', 0, 'USD')).toBe(0);
  });
});
