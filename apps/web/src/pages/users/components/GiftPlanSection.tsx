import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AdminUserSubscription, Tier } from '@keres/shared';
import { GIFT_MAX_MONTHS, GIFT_PROVIDER_ID } from '@keres/shared/metadata/Payments';
import { ApiRequestError } from '@/api/apiClient';
import { PaymentsApiService } from '@/api/PaymentsApiService';

/**
 * Gives a person a plan for a number of months. It is a payment of zero: it extends the plan they are on or opens
 * a period, nothing renews it, and what they pay afterwards starts where it ends. When they are on a paid
 * subscription that a provider still charges, for another plan, that renewal has to be cancelled first - which
 * needs the administrator to confirm that the person agreed to it.
 */
export function GiftPlanSection({
  userId,
  username,
  tiers,
  titleHidden = false,
}: {
  userId: string;
  username: string;
  tiers: Tier[];
  /** The dialog over it already names the flow, so the section heading would repeat it. */
  titleHidden?: boolean;
}) {
  const { t, i18n } = useTranslation('admin');
  const [current, setCurrent] = useState<AdminUserSubscription | null>(null);
  const [tierId, setTierId] = useState('');
  const [months, setMonths] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  // The localized failure, with the server's reason code attached when it sent one: the raw
  // server sentence is English whatever the panel language is, so it never reaches the screen.
  const failureText = (err: unknown): string => {
    const base = t('user_form.gift.failed');
    const code = err instanceof ApiRequestError ? err.code : undefined;
    return code ? `${base} (${code})` : base;
  };

  useEffect(() => {
    let ignore = false;
    PaymentsApiService.userSubscription(userId)
      .then((result) => {
        if (!ignore) setCurrent(result);
      })
      .catch((err) => {
        if (!ignore) setError(failureText(err));
      });
    return () => {
      ignore = true;
    };
  }, [userId, t]);

  const subscription = current?.subscription ?? null;
  const day = (iso: string) => new Date(iso).toLocaleDateString(i18n.language);
  const tierName = (id: string) => tiers.find((entry) => entry.id === id)?.name ?? id;
  // A provider that may still charge the person, for a plan other than the one being given.
  const needsCancel =
    !!subscription &&
    !!tierId &&
    subscription.status !== 'canceled' &&
    subscription.providerId !== GIFT_PROVIDER_ID &&
    !!subscription.providerReference &&
    !subscription.cancelAtPeriodEnd &&
    subscription.tierId !== tierId;

  const give = async () => {
    if (!tierId) return;
    const values = {
      username,
      plan: tierName(tierId),
      current: subscription ? tierName(subscription.tierId) : '',
      months,
    };
    const question = needsCancel
      ? t('user_form.gift.confirm_cancel', values) +
        (current?.canCancelAtProvider ? '' : ` ${t('user_form.gift.confirm_cancel_manual')}`)
      : t('user_form.gift.confirm', values);
    if (!confirm(question)) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const result = await PaymentsApiService.giveGift(userId, {
        tierId,
        months,
        ...(needsCancel ? { cancelRenewal: true, consent: true } : {}),
      });
      setCurrent(result);
      setDone(
        t('user_form.gift.done', {
          ...values,
          date: result.subscription ? day(result.subscription.paidUntil) : '',
        }),
      );
    } catch (err) {
      setError(failureText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="form-card" data-testid="gift-plan">
      {!titleHidden && <h2>{t('user_form.gift.title')}</h2>}
      <p className="hint">{t('user_form.gift.hint')}</p>
      <p data-testid="gift-current">
        {subscription
          ? t('user_form.gift.now', {
              plan: tierName(subscription.tierId),
              status: t(`payments.statuses.${subscription.status}`),
              date: day(subscription.paidUntil),
            }) +
            ' ' +
            (subscription.providerId === GIFT_PROVIDER_ID
              ? t('user_form.gift.is_gift')
              : subscription.cancelAtPeriodEnd
                ? t('user_form.gift.not_renewing')
                : t('user_form.gift.renewing'))
          : t('user_form.gift.none')}
      </p>
      <div>
        <label>
          {t('user_form.gift.plan')}
          <select value={tierId} onChange={(event) => setTierId(event.target.value)}>
            <option value="">{t('user_form.gift.choose')}</option>
            {tiers.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('user_form.gift.months')}
          <input
            type="number"
            min={1}
            max={GIFT_MAX_MONTHS}
            value={months}
            onChange={(event) => setMonths(Number(event.target.value))}
          />
        </label>
      </div>
      {needsCancel && subscription && (
        <p className="notice" role="alert" data-testid="gift-needs-cancel">
          {t('user_form.gift.needs_cancel', { current: tierName(subscription.tierId) })}
          {current?.canCancelAtProvider ? '' : ` ${t('user_form.gift.cannot_cancel_at_provider')}`}
        </p>
      )}
      <button
        type="button"
        className={needsCancel ? 'button-danger' : undefined}
        disabled={busy || !tierId || months < 1 || months > GIFT_MAX_MONTHS}
        onClick={() => void give()}
      >
        {needsCancel ? t('user_form.gift.cancel_and_give') : t('user_form.gift.give')}
      </button>
      {done && (
        <p className="success-text" role="status" data-testid="gift-done">
          {done}
        </p>
      )}
      {error && <p className="error-text">{error}</p>}
    </section>
  );
}
