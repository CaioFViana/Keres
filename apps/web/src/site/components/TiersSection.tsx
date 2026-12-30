import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchLandingTiers, type LandingTier, type LandingTiersResponse } from '@/site/api/landing';
import { formatBytes } from '@keres/shared/utils/formatBytes';
import { yearlyDiscountPercent } from '@keres/shared/utils/tierPricing';
import { formatPrice } from '@/site/content/pricing';
import { siteText } from '@/site/official';

type TiersState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; data: LandingTiersResponse };

function TierCard({
  tier,
  currency,
  infoOnly,
}: {
  tier: LandingTier;
  currency: string;
  infoOnly: boolean;
}) {
  const { t, i18n } = useTranslation();

  const limit = (label: string, value: number | null, format: (n: number) => string = String) => (
    <li>
      <span>{label}</span> <strong>{value === null ? t('tiers.unlimited') : format(value)}</strong>
    </li>
  );

  const monthly = tier.priceMonthlyCents;
  const yearly = tier.priceYearlyCents;
  const discount = yearlyDiscountPercent(monthly, yearly);
  // Every card renders the same two price rows - a hero and a sub-line - so the limits lists
  // below start at the same height on every card. A missing second row is a spacer, never
  // a missing element. In `info` mode there are no prices at all, so there are no rows either.
  const hero = monthly ?? yearly;
  const heroPeriod = monthly !== null ? t('tiers.per_month') : t('tiers.per_year');
  const showYearlyLine = monthly !== null && yearly !== null && !(monthly === 0 && yearly === 0);
  // The default plan is the one every new account starts on and nobody pays for: left without a price
  // it is still free, not "ask us". Any other plan without a price is the one sold by arrangement.
  const isFree = hero === 0 || (hero === null && tier.isDefault);
  const heroPrice = isFree ? (
    t('tiers.free')
  ) : hero === null ? null : (
    <>
      {formatPrice(hero, currency, i18n.language)}
      <span className="tier-period">{heroPeriod}</span>
    </>
  );

  return (
    <article className={`feature-card tier-card${tier.isDefault ? ' is-default' : ''}`}>
      <h3>
        {tier.name}
        {tier.isDefault && <span className="tier-badge">{t('tiers.default_badge')}</span>}
      </h3>
      {!infoOnly && (
        <div className="tier-prices">
          <p className="tier-price">
            {heroPrice ?? <a href="#contact">{t('tiers.custom_price')}</a>}
          </p>
          <p className="tier-subprice">
            {showYearlyLine ? (
              <>
                {formatPrice(yearly as number, currency, i18n.language)}
                <span className="tier-period">{t('tiers.per_year')}</span>
                {discount !== null && (
                  <span className="tier-badge">
                    {t('tiers.yearly_discount', { percent: discount })}
                  </span>
                )}
              </>
            ) : (
              ' '
            )}
          </p>
        </div>
      )}
      <ul className="tier-limits">
        {limit(t('tiers.stories'), tier.maxStories)}
        {limit(t('tiers.entities_per_story'), tier.maxEntitiesPerStory)}
        {limit(t('tiers.entities_total'), tier.maxEntitiesTotal)}
        {limit(t('tiers.storage_per_story'), tier.maxStorageBytesPerStory, formatBytes)}
        {limit(t('tiers.storage_total'), tier.maxStorageBytesTotal, formatBytes)}
        {tier.maxPublicationsPerDay === 0 ? (
          <li>
            <span>{t('tiers.publications_per_day')}</span> <strong>{t('tiers.none')}</strong>
          </li>
        ) : (
          limit(t('tiers.publications_per_day'), tier.maxPublicationsPerDay)
        )}
        {tier.maxPublishedArcs === undefined ? null : tier.maxPublishedArcs === 0 ? (
          <li>
            <span>{t('tiers.published_arcs')}</span> <strong>{t('tiers.none')}</strong>
          </li>
        ) : (
          limit(t('tiers.published_arcs'), tier.maxPublishedArcs)
        )}
        {tier.maxCommentsPerStory === undefined ? null : tier.maxCommentsPerStory === 0 ? (
          <li>
            <span>{t('tiers.comments_per_story')}</span> <strong>{t('tiers.none')}</strong>
          </li>
        ) : (
          limit(t('tiers.comments_per_story'), tier.maxCommentsPerStory)
        )}
        {tier.maxContributorsPerStory === undefined ? null : tier.maxContributorsPerStory === 0 ? (
          <li>
            <span>{t('tiers.contributors_per_story')}</span> <strong>{t('tiers.none')}</strong>
          </li>
        ) : (
          limit(t('tiers.contributors_per_story'), tier.maxContributorsPerStory)
        )}
      </ul>
    </article>
  );
}

export function TiersSection() {
  const { t } = useTranslation();
  const [state, setState] = useState<TiersState>({ status: 'loading' });

  const load = () => {
    setState({ status: 'loading' });
    fetchLandingTiers()
      .then((data) => setState({ status: 'ready', data }))
      .catch(() => setState({ status: 'error' }));
  };
  useEffect(load, []);

  // The server lists its plans for information only: neutral words, no prices, no way to buy.
  const infoOnly = state.status === 'ready' && state.data.display === 'info';

  return (
    <section className="band" id="tiers">
      <div className="section-inner">
        <header className="section-head">
          <h2 data-thread-knot>{infoOnly ? t('tiers.info_title') : t('tiers.title')}</h2>
          <p>{infoOnly ? t('tiers.info_lead') : siteText(t, 'tiers.lead')}</p>
        </header>
        {state.status === 'loading' && <p className="muted">{t('tiers.loading')}</p>}
        {state.status === 'error' && (
          <p>
            {t('tiers.load_failed')}{' '}
            <button type="button" className="button button-ghost" onClick={load}>
              {t('tiers.retry')}
            </button>
          </p>
        )}
        {state.status === 'ready' &&
          (state.data.tiers.length === 0 ? (
            <p className="muted">{infoOnly ? t('tiers.info_empty') : siteText(t, 'tiers.empty')}</p>
          ) : (
            <>
              <div className="tiers-grid">
                {state.data.tiers.map((tier) => (
                  <TierCard
                    key={tier.id}
                    tier={tier}
                    currency={state.data.currency}
                    infoOnly={infoOnly}
                  />
                ))}
              </div>
              {!infoOnly && (
                <p className="tiers-contact">
                  <a className="button button-primary" href="#contact">
                    {t('tiers.contact_cta')}
                  </a>
                </p>
              )}
            </>
          ))}
      </div>
    </section>
  );
}
