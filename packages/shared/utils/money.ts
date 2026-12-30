/**
 * Money in minor units, the one shape the whole system speaks (`amountCents`): cents for a
 * two-decimal currency, yen for JPY. The exponent is a property of the currency, not of the
 * provider - a conversion that hardcodes `/ 100` charges ¥10 for a ¥1000 tier through one
 * provider and reports ¥100000 through another, which is exactly the drift this module ends.
 */

/** Currencies whose minor unit is the unit itself (no subdivision in everyday use). */
export const ZERO_DECIMAL_CURRENCIES: ReadonlySet<string> = new Set(['JPY']);

/** How many decimal digits separate the minor unit from the major one (JPY: 0, most: 2). */
export function currencyExponent(currency: string): number {
  return ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase()) ? 0 : 2;
}

/** Minor units as the major-unit string a provider API expects (`"25.00"`, `"1000"` for JPY). */
export function formatMinorUnits(amountCents: number, currency: string): string {
  const exponent = currencyExponent(currency);
  if (exponent === 0) return String(Math.round(amountCents));
  return (amountCents / 10 ** exponent).toFixed(exponent);
}

/** A provider's major-unit string back to minor units; anything unparsable reads as 0. */
export function parseMajorUnits(value: string | undefined, currency: string): number {
  const parsed = Number(value ?? '0');
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.round(parsed * 10 ** currencyExponent(currency));
}

/**
 * A price given as major units plus nanos (Google Play's shape: `units` whole major units,
 * `nanos` the billionths) in minor units: ¥1000 reported by Play is 1000, not 100000.
 */
export function priceToMinorUnits(units: string, nanos: number, currency: string): number {
  const whole = Number(units);
  if (!Number.isFinite(whole)) return 0;
  const exponent = currencyExponent(currency);
  return Math.round(whole * 10 ** exponent + nanos / 10 ** (9 - exponent));
}
