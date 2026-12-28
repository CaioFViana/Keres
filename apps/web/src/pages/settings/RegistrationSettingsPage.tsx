import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgeVerificationMode, RegistrationSettings, Tier, TiersDisplay } from '@keres/shared';
import { RegistrationSettingsApiService } from '@/api/RegistrationSettingsApiService';
import { TierApiService } from '@/api/TierApiService';
import { AppearanceCard } from './components/AppearanceCard';
import { SettingFieldCard, SettingsSaveBar, SettingToggleCard } from './components/SettingCard';
import { ShowcaseSettingsCard } from './components/ShowcaseSettingsCard';

const SECTION_IDS = ['settings-registration', 'settings-showcase', 'settings-appearance'] as const;

export function RegistrationSettingsPage() {
  const { t } = useTranslation('admin');
  const [settings, setSettings] = useState<RegistrationSettings | null>(null);
  // Read-only: the server's age-verification mode. Undefined while loading, or on a server too old to say.
  const [ageMode, setAgeMode] = useState<AgeVerificationMode | undefined>(undefined);
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tierError, setTierError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [tab, setTab] = useState<(typeof SECTION_IDS)[number]>(SECTION_IDS[0]);

  useEffect(() => {
    RegistrationSettingsApiService.get()
      .then((loaded) => {
        const { ageVerificationMode, ...row } = loaded;
        setAgeMode(ageVerificationMode);
        setSettings(row);
        setSavedSnapshot(JSON.stringify(row));
      })
      .catch((err) => setError(err.message));
    TierApiService.list()
      .then(setTiers)
      .catch((err) =>
        setTierError(err instanceof Error ? err.message : t('settings.loadTiersFailed')),
      );
  }, []);

  const sections = [
    { id: SECTION_IDS[0], label: t('settings.registration') },
    { id: SECTION_IDS[1], label: t('showcaseSettings.title') },
    { id: SECTION_IDS[2], label: t('appearance.title') },
  ];

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      settings?.maxUsers !== null &&
      settings?.maxUsers !== undefined &&
      (!Number.isInteger(settings.maxUsers) || settings.maxUsers < 0)
    ) {
      setError(t('common.nonNegativeInteger'));
      return;
    }
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      if (!settings) return;
      const updated = await RegistrationSettingsApiService.update({
        isRegistrationOpen: settings.isRegistrationOpen,
        maxUsers: settings.maxUsers,
        autoManage: settings.autoManage,
        allowNsfw: settings.allowNsfw,
        requireAccountOnboarding: settings.requireAccountOnboarding,
        defaultTierId: settings.defaultTierId,
        currency: settings.currency,
        tiersDisplay: settings.tiersDisplay,
      });
      setSettings(updated);
      setSavedSnapshot(JSON.stringify(updated));
      setMessage(t('settings.saved'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const dirty = savedSnapshot !== null && JSON.stringify(settings) !== savedSnapshot;

  const discard = () => {
    if (savedSnapshot === null) return;
    setSettings(JSON.parse(savedSnapshot) as RegistrationSettings);
    setError(null);
    setMessage(null);
  };

  // The page gathers more than one subject: registration, public site and appearance. The last two
  // do not depend on the first one loading, so they stay usable even if it fails.
  return (
    <div>
      <div className="page-header">
        <h1>{t('settings.title')}</h1>
      </div>

      <div className="tabs" role="tablist" aria-label={t('settings.sectionsLabel')}>
        {sections.map((section) => (
          <button
            key={section.id}
            type="button"
            role="tab"
            aria-selected={tab === section.id}
            className={tab === section.id ? 'tab active' : 'tab button-secondary'}
            onClick={() => setTab(section.id)}
          >
            {section.label}
          </button>
        ))}
      </div>

      <div className="settings-sections">
        {!settings ? (
          <p className="loading-text">
            {error ? <span className="error-text">{error}</span> : t('common.loading')}
          </p>
        ) : (
          tab === SECTION_IDS[0] && (
            <form className="form-card settings-section" onSubmit={(e) => void save(e)}>
              <h2>{t('settings.registration')}</h2>

              <div className="setting-group">
                <h3>{t('settings.accessGroup')}</h3>
                <SettingToggleCard
                  icon="autoManage"
                  title={t('settings.autoManage')}
                  description={t('settings.autoManageDescription')}
                  checked={settings.autoManage}
                  onChange={(checked) => setSettings({ ...settings, autoManage: checked })}
                />
                <SettingToggleCard
                  icon="registrationOpen"
                  title={t('settings.registrationOpen')}
                  description={t('settings.registrationOpenDescription')}
                  checked={settings.isRegistrationOpen}
                  disabled={settings.autoManage}
                  onChange={(checked) => setSettings({ ...settings, isRegistrationOpen: checked })}
                />
                <SettingFieldCard
                  icon="maxUsers"
                  title={t('settings.maxUsers')}
                  description={t('settings.maxUsersDescription')}
                >
                  <input
                    type="number"
                    min={0}
                    value={settings.maxUsers ?? ''}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        maxUsers: e.target.value === '' ? null : Number(e.target.value),
                      })
                    }
                  />
                </SettingFieldCard>
              </div>

              <div className="setting-group">
                <h3>{t('settings.accountGroup')}</h3>
                <SettingToggleCard
                  icon="onboarding"
                  title={t('settings.requireAccountOnboarding')}
                  description={t('settings.requireAccountOnboardingHint')}
                  checked={settings.requireAccountOnboarding}
                  onChange={(checked) =>
                    setSettings({ ...settings, requireAccountOnboarding: checked })
                  }
                />
                <SettingFieldCard
                  icon="defaultTier"
                  title={t('settings.defaultTier')}
                  description={t('settings.defaultTierHint')}
                  descriptionTestId="default-tier-hint"
                >
                  <select
                    value={settings.defaultTierId ?? ''}
                    onChange={(e) =>
                      setSettings({ ...settings, defaultTierId: e.target.value || null })
                    }
                  >
                    <option value="">{t('settings.defaultTierNone')}</option>
                    {tiers.map((tier) => (
                      <option key={tier.id} value={tier.id}>
                        {tier.name}
                      </option>
                    ))}
                  </select>
                </SettingFieldCard>
              </div>

              <div className="setting-group">
                <h3>{t('settings.contentGroup')}</h3>
                <SettingToggleCard
                  icon="nsfw"
                  title={t('settings.allowNsfw')}
                  description={t('settings.allowNsfwHint')}
                  checked={settings.allowNsfw}
                  onChange={(checked) => setSettings({ ...settings, allowNsfw: checked })}
                />
                <p className="hint" data-testid="nsfw-verified-only-hint">
                  {t('settings.allowNsfwVerifiedOnly')}
                </p>
                {ageMode && (
                  <p className="hint" data-testid="age-verification-mode">
                    {t('settings.ageVerificationLine', {
                      mode: t(`settings.ageVerificationModes.${ageMode}`),
                    })}
                  </p>
                )}
              </div>

              <div className="setting-group">
                <h3>{t('settings.plansGroup')}</h3>
                <SettingFieldCard
                  icon="currency"
                  title={t('settings.currency')}
                  description={t('settings.currencyHint')}
                >
                  <input
                    type="text"
                    value={settings.currency ?? ''}
                    maxLength={3}
                    onChange={(e) =>
                      setSettings({ ...settings, currency: e.target.value.toUpperCase() })
                    }
                  />
                </SettingFieldCard>
                <SettingFieldCard
                  icon="tiersDisplay"
                  title={t('settings.tiersDisplay')}
                  description={t('settings.tiersDisplayHint')}
                  descriptionTestId="tiers-display-hint"
                >
                  <select
                    value={settings.tiersDisplay}
                    onChange={(e) =>
                      setSettings({ ...settings, tiersDisplay: e.target.value as TiersDisplay })
                    }
                  >
                    <option value="sale">{t('settings.tiersDisplaySale')}</option>
                    <option value="info">{t('settings.tiersDisplayInfo')}</option>
                  </select>
                </SettingFieldCard>
              </div>

              {tierError && <p className="error-text">{tierError}</p>}
              {error && <p className="error-text">{error}</p>}
              {message && <p className="success-text">{message}</p>}
              <SettingsSaveBar
                submit
                status={dirty ? t('settings.unsavedChanges') : t('settings.allSaved')}
                dirty={dirty}
                saving={saving}
                discardLabel={t('common.discard')}
                saveLabel={saving ? t('common.saving') : t('settings.saveRegistration')}
                onDiscard={discard}
              />
            </form>
          )
        )}

        {tab === SECTION_IDS[1] && <ShowcaseSettingsCard />}
        {tab === SECTION_IDS[2] && <AppearanceCard />}
      </div>
    </div>
  );
}
