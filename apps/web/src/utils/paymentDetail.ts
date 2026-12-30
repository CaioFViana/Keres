/**
 * The server writes the detail of a payment event in English, in the one language every administrator can
 * read the database in. The panel shows it in the administrator's own: the lines the server is known to
 * write are recognised and said again from the panel's texts, and a line it does not know is shown as it was
 * written.
 */
import type { TFunction } from 'i18next';

interface DetailForm {
  pattern: RegExp;
  key: string;
  /** The values of the line, taken from what the pattern captured. */
  params?: (match: RegExpExecArray) => Record<string, string>;
}

const FORMS: DetailForm[] = [
  {
    pattern: /^(\d+) month\(s\) by (.+?); (\d+) day\(s\) of (.+) became (\d+)$/,
    key: 'gift_converted',
    params: ([, months, by, left, from, became]) => ({ months, by, left, from, became }),
  },
  {
    pattern: /^(\d+) month\(s\) by (.+)$/,
    key: 'gift',
    params: ([, months, by]) => ({ months, by }),
  },
  { pattern: /^Asked by the user; it ends when the paid period does\.$/, key: 'canceled_by_user' },
  { pattern: /^Canceled at the provider\.$/, key: 'canceled_at_provider' },
  { pattern: /^The paid period ended\.$/, key: 'period_ended' },
  {
    pattern: /^Paid until (.+)\.$/,
    key: 'paid_until',
    params: ([, until]) => ({ until }),
  },
  {
    pattern: /^Unpaid for (\d+) days\.$/,
    key: 'unpaid_for',
    params: ([, days]) => ({ days }),
  },
  { pattern: /^Unmatched (.+)$/, key: 'unmatched', params: ([, type]) => ({ type }) },
  {
    pattern: /^Refused: the purchase token belongs to another account\.$/,
    key: 'refused_other_account',
  },
  {
    pattern: /^Refused: the same charge was already applied under another id\.$/,
    key: 'refused_duplicate',
  },
  {
    pattern: /^Changed from (.+): (\d+) day\(s\) left became (\d+)\.$/,
    key: 'changed_from',
    params: ([, from, left, became]) => ({ from, left, became }),
  },
  { pattern: /^Refunded in full: the period it paid for ends now\.$/, key: 'refunded_full' },
  {
    pattern: /^An earlier payment was refunded: the current period stands\.$/,
    key: 'refunded_earlier',
  },
  { pattern: /^Partly refunded: the period stands\.$/, key: 'refunded_partly' },
  {
    pattern: /^The account was closed; the renewal had already been stopped\.$/,
    key: 'closed_stopped',
  },
  {
    pattern:
      /^The account was closed; the connector cannot stop renewals, so stop it at the provider\.$/,
    key: 'closed_connector',
  },
  { pattern: /^The account was closed\.$/, key: 'closed' },
];

/** What to show for a payment event's detail: the line in the panel's language when it is a known one. */
export function paymentDetailText(detail: string | null, t: TFunction): string {
  if (!detail) return '-';
  for (const form of FORMS) {
    const match = form.pattern.exec(detail);
    if (match) return t(`payments.details.${form.key}`, form.params?.(match) ?? {});
  }
  return detail;
}
