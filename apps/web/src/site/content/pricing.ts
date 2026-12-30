import { currencyExponent } from '@keres/shared/utils/money';

/**
 * Pricing display for the landing build's tiers section. The discount percent and the byte
 * formatting come from `@keres/shared` (imported by the tiers section); what stays here is
 * only the locale-aware price rendering.
 */

/** Minor units (1990) in `currency` for `locale`, with a plain fallback. */
export function formatPrice(cents: number, currency: string, locale: string): string {
  // Intl formats major units, so divide by the currency's own exponent: ¥1000 of minor
  // units is ¥1,000, not ¥10 every time a zero-decimal currency is priced.
  const divisor = 10 ** currencyExponent(currency);
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / divisor);
  } catch {
    return `${(cents / divisor).toFixed(currencyExponent(currency))} ${currency}`;
  }
}
