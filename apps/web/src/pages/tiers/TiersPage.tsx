import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Tier, TierCreateInput } from '@keres/shared';
import { yearlyDiscountPercent } from '@keres/shared/utils/tierPricing';
import { RegistrationSettingsApiService } from '@/api/RegistrationSettingsApiService';
import { TierApiService } from '@/api/TierApiService';
import { Checkbox } from '@/components/Checkbox';
import { Modal } from '@/components/Modal';
import { StorageLimitInput } from './components/StorageLimitInput';
import { formatStorage } from '@/utils/storageUnits';

const emptyForm: TierCreateInput = {
  name: '',
  isDefault: false,
  maxStories: null,
  maxEntitiesPerStory: null,
  maxEntitiesTotal: null,
  maxStorageBytesPerStory: null,
  maxStorageBytesTotal: null,
  maxPublicationsPerDay: null,
  maxPublishedArcs: null,
  maxCommentsPerStory: null,
  maxContributorsPerStory: null,
  maxMessagesPerDay: null,
  maxNewsPostsPerDay: null,
  maxNewsMediaBytesPerPost: null,
  maxNewsImagesPerPost: null,
  maxNewsStorageBytesTotal: null,
  priceMonthlyCents: null,
  priceYearlyCents: null,
  playMonthlyProductId: null,
  playYearlyProductId: null,
  webMonthlyEnabled: true,
  webYearlyEnabled: true,
  isPublicForSale: false,
  sortOrder: 0,
};

function toNumberOrNull(value: string): number | null {
  if (value.trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Prices are typed in currency units (19.90) and stored in minor units (1990). */
function toCentsOrNull(value: string): number | null {
  if (value.trim() === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

function fromCents(cents: number | null | undefined): string {
  return cents === null || cents === undefined ? '' : String(cents / 100);
}

/** One label/value row inside a tier card's group. */
function fact(label: string, value: ReactNode) {
  return (
    <div className="tier-fact">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

export function TiersPage() {
  const { t, i18n } = useTranslation('admin');
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  // Bumped whenever a record is loaded into the form, so inputs that keep their own text start over.
  const [formVersion, setFormVersion] = useState(0);
  const [form, setForm] = useState<TierCreateInput>(emptyForm);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // The one system currency prices are expressed in. Unknown until the settings load: no price
  // is ever labelled with a guessed currency, and a failed load says so above the prices.
  const [currency, setCurrency] = useState<string | null>(null);
  const [currencyError, setCurrencyError] = useState(false);

  const load = () => {
    setLoading(true);
    TierApiService.list(true)
      .then(setTiers)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
    RegistrationSettingsApiService.get()
      .then((settings) => {
        if (settings.currency) {
          setCurrency(settings.currency);
          setCurrencyError(false);
        } else {
          setCurrencyError(true);
        }
      })
      .catch(() => setCurrencyError(true));
  };
  useEffect(load, []);

  const startEdit = (tier: Tier) => {
    setEditingId(tier.id);
    setFormVersion((v) => v + 1);
    setForm({
      name: tier.name,
      isDefault: tier.isDefault,
      maxStories: tier.maxStories,
      maxEntitiesPerStory: tier.maxEntitiesPerStory,
      maxEntitiesTotal: tier.maxEntitiesTotal,
      maxStorageBytesPerStory: tier.maxStorageBytesPerStory,
      maxStorageBytesTotal: tier.maxStorageBytesTotal,
      maxPublicationsPerDay: tier.maxPublicationsPerDay,
      maxPublishedArcs: tier.maxPublishedArcs ?? null,
      maxCommentsPerStory: tier.maxCommentsPerStory ?? null,
      maxContributorsPerStory: tier.maxContributorsPerStory ?? null,
      maxMessagesPerDay: tier.maxMessagesPerDay,
      maxNewsPostsPerDay: tier.maxNewsPostsPerDay ?? null,
      maxNewsMediaBytesPerPost: tier.maxNewsMediaBytesPerPost ?? null,
      maxNewsImagesPerPost: tier.maxNewsImagesPerPost ?? null,
      maxNewsStorageBytesTotal: tier.maxNewsStorageBytesTotal ?? null,
      priceMonthlyCents: tier.priceMonthlyCents ?? null,
      priceYearlyCents: tier.priceYearlyCents ?? null,
      playMonthlyProductId: tier.playMonthlyProductId ?? null,
      playYearlyProductId: tier.playYearlyProductId ?? null,
      webMonthlyEnabled: tier.webMonthlyEnabled ?? true,
      webYearlyEnabled: tier.webYearlyEnabled ?? true,
      isPublicForSale: tier.isPublicForSale ?? false,
      sortOrder: tier.sortOrder ?? 0,
    });
  };

  const startNew = () => {
    setEditingId('new');
    setFormVersion((v) => v + 1);
    setForm(emptyForm);
  };

  const cancel = () => {
    setEditingId(null);
    setForm(emptyForm);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    // The API rejects negatives, but the form should say so itself instead of round-tripping a 400.
    const ceilings = [
      form.maxStories,
      form.maxEntitiesPerStory,
      form.maxEntitiesTotal,
      form.maxStorageBytesPerStory,
      form.maxStorageBytesTotal,
      form.maxPublicationsPerDay,
      form.maxPublishedArcs,
      form.maxCommentsPerStory,
      form.maxContributorsPerStory,
      form.maxMessagesPerDay,
      form.maxNewsPostsPerDay,
      form.maxNewsImagesPerPost,
      form.maxNewsMediaBytesPerPost,
      form.maxNewsStorageBytesTotal,
    ];
    if (
      ceilings.some(
        (value) => value !== null && value !== undefined && (!Number.isInteger(value) || value < 0),
      )
    ) {
      setError(t('common.non_negative_integer'));
      return;
    }
    setError(null);
    setSaving(true);
    try {
      if (editingId === 'new') {
        await TierApiService.create(form);
      } else if (editingId) {
        await TierApiService.update(editingId, form);
      }
      cancel();
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.save_failed'));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (tier: Tier) => {
    if (!confirm(t('tiers.confirm_delete', { name: tier.name }))) return;
    try {
      await TierApiService.softDelete(tier.id);
      load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : t('common.delete_failed'));
    }
  };

  const limitInput = (label: string, key: keyof TierCreateInput) => (
    <label>
      {label} <span className="hint">{t('common.blank_unlimited')}</span>
      <input
        type="number"
        min={0}
        value={form[key] === null || form[key] === undefined ? '' : String(form[key])}
        onChange={(e) => setForm((f) => ({ ...f, [key]: toNumberOrNull(e.target.value) }))}
      />
    </label>
  );

  const priceInput = (label: string, key: 'priceMonthlyCents' | 'priceYearlyCents') => (
    <label>
      {label}
      {currency ? ` (${currency})` : ''} <span className="hint">{t('tiers.price_hint')}</span>
      <input
        type="number"
        min="0"
        step="0.01"
        value={fromCents(form[key])}
        onChange={(e) => setForm((f) => ({ ...f, [key]: toCentsOrNull(e.target.value) }))}
      />
    </label>
  );

  /** The Play Console subscription id selling this period; blank means not sold in the app. */
  const productInput = (label: string, key: 'playMonthlyProductId' | 'playYearlyProductId') => (
    <label>
      {label} <span className="hint">{t('tiers.play_products_hint')}</span>
      <input
        type="text"
        value={form[key] ?? ''}
        onChange={(e) => {
          const trimmed = e.target.value.trim();
          setForm((f) => ({ ...f, [key]: trimmed === '' ? null : trimmed }));
        }}
      />
    </label>
  );

  const formatPrice = (cents: number | null | undefined): string => {
    if (cents === null || cents === undefined) return t('common.none');
    if (cents === 0) return t('tiers.free');
    // No currency known (still loading, or the load failed and said so above): the bare amount,
    // never a guessed label.
    if (!currency) return (cents / 100).toFixed(2);
    try {
      return new Intl.NumberFormat(i18n.language, {
        style: 'currency',
        currency,
      }).format(cents / 100);
    } catch {
      return `${(cents / 100).toFixed(2)} ${currency}`;
    }
  };

  const discount = yearlyDiscountPercent(form.priceMonthlyCents, form.priceYearlyCents);

  return (
    <div>
      <div className="page-header">
        <h1>{t('tiers.title')}</h1>
        <button type="button" onClick={startNew}>
          {t('tiers.new_tier')}
        </button>
      </div>

      <div className="notice" data-testid="free-plan-note">
        <p>{t('tiers.free_plan_note')}</p>
        <p>{t('tiers.paid_only_note')}</p>
      </div>

      {error && <p className="error-text">{error}</p>}
      {currencyError && <p className="error-text">{t('tiers.currency_load_failed')}</p>}

      {editingId && (
        <Modal
          title={editingId === 'new' ? t('tiers.new_tier') : t('tiers.edit_tier')}
          onClose={cancel}
        >
          <form className="form-card" onSubmit={(e) => void save(e)}>
            <label>
              {t('tiers.name')}
              <input
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                required
              />
            </label>
            <Checkbox
              checked={form.isDefault}
              onChange={(checked) => setForm((f) => ({ ...f, isDefault: checked }))}
            >
              {t('tiers.is_default')}
            </Checkbox>
            <p className="hint" data-testid="default-note">
              {t('tiers.default_note')}
            </p>
            {limitInput(t('tiers.max_stories'), 'maxStories')}
            {limitInput(t('tiers.max_entities_per_story'), 'maxEntitiesPerStory')}
            {limitInput(t('tiers.max_entities_total'), 'maxEntitiesTotal')}
            <StorageLimitInput
              key={`${formVersion}-story`}
              label={t('tiers.max_storage_bytes_per_story')}
              value={form.maxStorageBytesPerStory ?? null}
              onChange={(bytes) => setForm((f) => ({ ...f, maxStorageBytesPerStory: bytes }))}
            />
            <StorageLimitInput
              key={`${formVersion}-total`}
              label={t('tiers.max_storage_bytes_total')}
              value={form.maxStorageBytesTotal ?? null}
              onChange={(bytes) => setForm((f) => ({ ...f, maxStorageBytesTotal: bytes }))}
            />
            {limitInput(t('tiers.max_publications_per_day'), 'maxPublicationsPerDay')}
            {limitInput(t('tiers.max_published_arcs'), 'maxPublishedArcs')}
            {limitInput(t('tiers.max_comments_per_story'), 'maxCommentsPerStory')}
            <p className="hint" data-testid="comments-note">
              {t('tiers.comments_note')}
            </p>
            {limitInput(t('tiers.max_contributors_per_story'), 'maxContributorsPerStory')}
            <p className="hint" data-testid="contributors-note">
              {t('tiers.contributors_note')}
            </p>
            {limitInput(t('tiers.max_messages_per_day'), 'maxMessagesPerDay')}
            {limitInput(t('tiers.max_news_posts_per_day'), 'maxNewsPostsPerDay')}
            {limitInput(t('tiers.max_news_images_per_post'), 'maxNewsImagesPerPost')}
            <StorageLimitInput
              key={`${formVersion}-news-media`}
              label={t('tiers.max_news_media_bytes_per_post')}
              value={form.maxNewsMediaBytesPerPost ?? null}
              onChange={(bytes) => setForm((f) => ({ ...f, maxNewsMediaBytesPerPost: bytes }))}
            />
            <StorageLimitInput
              key={`${formVersion}-news-total`}
              label={t('tiers.max_news_storage_bytes_total')}
              value={form.maxNewsStorageBytesTotal ?? null}
              onChange={(bytes) => setForm((f) => ({ ...f, maxNewsStorageBytesTotal: bytes }))}
            />

            <Checkbox
              checked={form.isPublicForSale ?? false}
              onChange={(checked) => setForm((f) => ({ ...f, isPublicForSale: checked }))}
            >
              {t('tiers.for_sale')}
            </Checkbox>
            {priceInput(t('tiers.price_monthly'), 'priceMonthlyCents')}
            {priceInput(t('tiers.price_yearly'), 'priceYearlyCents')}
            {productInput(t('tiers.play_monthly_product'), 'playMonthlyProductId')}
            {productInput(t('tiers.play_yearly_product'), 'playYearlyProductId')}
            <Checkbox
              checked={form.webMonthlyEnabled ?? true}
              onChange={(checked) => setForm((f) => ({ ...f, webMonthlyEnabled: checked }))}
            >
              {t('tiers.web_monthly')} <span className="hint">{t('tiers.web_hint')}</span>
            </Checkbox>
            <Checkbox
              checked={form.webYearlyEnabled ?? true}
              onChange={(checked) => setForm((f) => ({ ...f, webYearlyEnabled: checked }))}
            >
              {t('tiers.web_yearly')} <span className="hint">{t('tiers.web_hint')}</span>
            </Checkbox>
            {discount !== null && (
              <p className="hint">{t('tiers.yearly_discount', { percent: discount })}</p>
            )}
            <label>
              {t('tiers.sort_order')}
              <input
                type="number"
                step="1"
                value={form.sortOrder ?? 0}
                onChange={(e) =>
                  setForm((f) => ({ ...f, sortOrder: toNumberOrNull(e.target.value) ?? 0 }))
                }
              />
            </label>
            <div className="form-actions">
              <button type="submit" disabled={saving}>
                {saving ? t('common.saving') : t('common.save')}
              </button>
              <button type="button" className="button-secondary" onClick={cancel}>
                {t('common.cancel')}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {loading ? (
        <p className="loading-text">{t('common.loading')}</p>
      ) : tiers.length === 0 ? (
        <p className="empty-state">{t('tiers.empty')}</p>
      ) : (
        <div className="tier-grid">
          {tiers.map((tier) => (
            <article
              key={tier.id}
              className={`tier-card${tier.isDeleted ? ' is-deleted' : ''}`}
              aria-label={tier.name}
            >
              <div className="tier-card-head">
                <h3>{tier.name}</h3>
                <div className="tier-badges">
                  {tier.isDefault && (
                    <span className="status-badge accent">{t('tiers.column_default')}</span>
                  )}
                  {tier.isPublicForSale && !tier.isDeleted && (
                    <span className="status-badge accent">{t('tiers.column_for_sale')}</span>
                  )}
                  {tier.isDeleted && (
                    <span className="status-badge deleted">{t('tiers.status_deleted')}</span>
                  )}
                </div>
              </div>
              <section aria-label={t('tiers.group_limits')}>
                <h4>{t('tiers.group_limits')}</h4>
                <dl className="tier-facts">
                  {fact(t('tiers.max_stories'), tier.maxStories ?? '∞')}
                  {fact(t('tiers.column_max_entities_per_story'), tier.maxEntitiesPerStory ?? '∞')}
                  {fact(t('tiers.max_entities_total'), tier.maxEntitiesTotal ?? '∞')}
                  {fact(
                    t('tiers.column_max_publications_per_day'),
                    tier.maxPublicationsPerDay ?? '∞',
                  )}
                  {fact(t('tiers.column_max_published_arcs'), tier.maxPublishedArcs ?? '∞')}
                  {fact(t('tiers.column_max_comments_per_story'), tier.maxCommentsPerStory ?? '∞')}
                  {fact(
                    t('tiers.column_max_contributors_per_story'),
                    tier.maxContributorsPerStory ?? '∞',
                  )}
                  {fact(t('tiers.column_max_messages_per_day'), tier.maxMessagesPerDay ?? '∞')}
                  {fact(t('tiers.max_news_posts_per_day'), tier.maxNewsPostsPerDay ?? '∞')}
                  {fact(t('tiers.max_news_images_per_post'), tier.maxNewsImagesPerPost ?? '∞')}
                </dl>
              </section>
              <section aria-label={t('tiers.group_storage')}>
                <h4>{t('tiers.group_storage')}</h4>
                <dl className="tier-facts">
                  {fact(
                    t('tiers.column_max_storage_per_story'),
                    formatStorage(tier.maxStorageBytesPerStory),
                  )}
                  {fact(
                    t('tiers.column_max_storage_total'),
                    formatStorage(tier.maxStorageBytesTotal),
                  )}
                  {fact(
                    t('tiers.max_news_media_bytes_per_post'),
                    formatStorage(tier.maxNewsMediaBytesPerPost ?? null),
                  )}
                  {fact(
                    t('tiers.max_news_storage_bytes_total'),
                    formatStorage(tier.maxNewsStorageBytesTotal ?? null),
                  )}
                </dl>
              </section>
              <section aria-label={t('tiers.group_prices')}>
                <h4>{t('tiers.group_prices')}</h4>
                <dl className="tier-facts">
                  {fact(t('tiers.column_price_monthly'), formatPrice(tier.priceMonthlyCents))}
                  {fact(t('tiers.column_price_yearly'), formatPrice(tier.priceYearlyCents))}
                </dl>
              </section>
              <section aria-label={t('tiers.group_stores')}>
                <h4>{t('tiers.group_stores')}</h4>
                <dl className="tier-facts">
                  {fact(t('tiers.play_monthly_product'), tier.playMonthlyProductId ?? '—')}
                  {fact(t('tiers.play_yearly_product'), tier.playYearlyProductId ?? '—')}
                  {fact(
                    t('tiers.web_monthly'),
                    (tier.webMonthlyEnabled ?? true) ? t('tiers.yes') : t('tiers.no'),
                  )}
                  {fact(
                    t('tiers.web_yearly'),
                    (tier.webYearlyEnabled ?? true) ? t('tiers.yes') : t('tiers.no'),
                  )}
                </dl>
              </section>
              {!tier.isDeleted && (
                <div className="tier-card-actions">
                  <button type="button" onClick={() => startEdit(tier)}>
                    {t('common.edit')}
                  </button>
                  <button type="button" className="button-danger" onClick={() => void remove(tier)}>
                    {t('common.delete')}
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      {notice && (
        <Modal title={t('common.notice')} onClose={() => setNotice(null)}>
          <p>{notice}</p>
        </Modal>
      )}
    </div>
  );
}
