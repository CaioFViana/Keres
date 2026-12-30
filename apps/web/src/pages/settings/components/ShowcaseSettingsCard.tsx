import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ShowcaseSettingsApiService,
  type ShowcaseSettings,
} from '@/api/ShowcaseSettingsApiService';
import { PALETTE_NAMES, paletteLabel } from '@/theme/theme';
import { SettingCard, SettingFieldCard, SettingsSaveBar, SettingToggleCard } from './SettingCard';

/**
 * Controls for the pages hosted on the API's own origin.
 *
 * The root resolves in order: the landing page when it is enabled, otherwise the hosted client
 * at `/client`, otherwise the showcase, otherwise the API docs. The showcase and the landing
 * start off, while the hosted client starts on. Turning any off deletes no data.
 *
 * The toggles and the branding are one draft, saved together by the section's save bar; the
 * logo is its own action (upload/remove apply at once) with its own confirmation, because
 * picking a file is already the deliberate gesture.
 */
export function ShowcaseSettingsCard() {
  const { t } = useTranslation('admin');
  const [settings, setSettings] = useState<ShowcaseSettings | null>(null);
  const [toggles, setToggles] = useState({
    isShowcaseEnabled: false,
    isHostedClientEnabled: false,
    isLandingEnabled: false,
    isFavoriteCountsPublic: false,
    isNewsTimelineLoginRequired: true,
    isSearchEngineDiscoverable: false,
  });
  const [siteName, setSiteName] = useState('');
  const [sitePalette, setSitePalette] = useState('default');
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Drafts follow the server once, on load - afterwards they are the operator's until saved.
  useEffect(() => {
    ShowcaseSettingsApiService.get()
      .then((loaded) => {
        setSettings(loaded);
        const draft = {
          isShowcaseEnabled: loaded.isShowcaseEnabled,
          isHostedClientEnabled: loaded.isHostedClientEnabled,
          isLandingEnabled: loaded.isLandingEnabled ?? false,
          isFavoriteCountsPublic: loaded.isFavoriteCountsPublic ?? false,
          isNewsTimelineLoginRequired: loaded.isNewsTimelineLoginRequired ?? true,
          isSearchEngineDiscoverable: loaded.isSearchEngineDiscoverable ?? false,
        };
        setToggles(draft);
        const name = loaded.siteName ?? 'Keres';
        const palette = loaded.sitePalette ?? 'default';
        setSiteName(name);
        setSitePalette(palette);
        setSavedSnapshot(JSON.stringify({ ...draft, siteName: name, sitePalette: palette }));
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : t('showcase_settings.load_failed')),
      );
  }, []);

  const draft = { ...toggles, siteName, sitePalette };
  const dirty = savedSnapshot !== null && JSON.stringify(draft) !== savedSnapshot;

  const save = async () => {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      setSettings(await ShowcaseSettingsApiService.update(draft));
      setSavedSnapshot(JSON.stringify(draft));
      setMessage(t('settings.saved'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.save_failed'));
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    if (savedSnapshot === null) return;
    const saved = JSON.parse(savedSnapshot) as typeof draft;
    const { siteName: name, sitePalette: palette, ...savedToggles } = saved;
    setToggles(savedToggles);
    setSiteName(name);
    setSitePalette(palette);
    setError(null);
    setMessage(null);
  };

  const upload = async (file: File) => {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      setSettings(await ShowcaseSettingsApiService.uploadLogo(file));
      setMessage(t('showcase_settings.logo_saved'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.save_failed'));
    } finally {
      setSaving(false);
    }
  };

  const removeLogo = async () => {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      setSettings(await ShowcaseSettingsApiService.deleteLogo());
      setMessage(t('showcase_settings.logo_removed'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.save_failed'));
    } finally {
      setSaving(false);
    }
  };

  // The public logo route, cache-busted by the upload instant the settings carry.
  const logoUrl =
    settings?.logoContentType && settings.logoUpdatedAt
      ? `/api/public/showcase-logo?v=${Date.parse(settings.logoUpdatedAt)}`
      : null;

  return (
    <div className="form-card">
      <h2>{t('showcase_settings.title')}</h2>
      <p className="hint">{t('showcase_settings.description')}</p>

      {!settings &&
        (error ? (
          <p className="error-text">{error}</p>
        ) : (
          <p className="loading-text">{t('common.loading')}</p>
        ))}

      {settings && (
        <>
          <div className="setting-group">
            <h3>{t('showcase_settings.surfaces_group')}</h3>
            <SettingToggleCard
              icon="showcase"
              title={t('showcase_settings.enabled')}
              description={t('showcase_settings.enabled_description')}
              checked={toggles.isShowcaseEnabled}
              disabled={saving}
              onChange={(checked) =>
                setToggles((prev) => ({ ...prev, isShowcaseEnabled: checked }))
              }
            />
            <SettingToggleCard
              icon="landing"
              title={t('showcase_settings.landing_enabled')}
              description={t('showcase_settings.landing_enabled_description')}
              checked={toggles.isLandingEnabled}
              disabled={saving}
              onChange={(checked) => setToggles((prev) => ({ ...prev, isLandingEnabled: checked }))}
            />
            <SettingToggleCard
              icon="hostedClient"
              title={t('showcase_settings.hosted_client_enabled')}
              description={t('showcase_settings.hosted_client_enabled_description')}
              checked={toggles.isHostedClientEnabled}
              disabled={saving}
              onChange={(checked) =>
                setToggles((prev) => ({ ...prev, isHostedClientEnabled: checked }))
              }
            />
          </div>

          <div className="setting-group">
            <h3>{t('showcase_settings.discovery_group')}</h3>
            <SettingToggleCard
              icon="search"
              title={t('showcase_settings.search_engine_discoverable')}
              description={t('showcase_settings.search_engine_discoverable_description')}
              checked={toggles.isSearchEngineDiscoverable}
              disabled={saving}
              onChange={(checked) =>
                setToggles((prev) => ({ ...prev, isSearchEngineDiscoverable: checked }))
              }
            />
            <SettingToggleCard
              icon="favourites"
              title={t('showcase_settings.favorite_counts_public')}
              description={t('showcase_settings.favorite_counts_public_description')}
              checked={toggles.isFavoriteCountsPublic}
              disabled={saving}
              onChange={(checked) =>
                setToggles((prev) => ({ ...prev, isFavoriteCountsPublic: checked }))
              }
            />
            <SettingToggleCard
              icon="login"
              title={t('showcase_settings.news_timeline_login_required')}
              description={t('showcase_settings.news_timeline_login_required_description')}
              checked={toggles.isNewsTimelineLoginRequired}
              disabled={saving}
              onChange={(checked) =>
                setToggles((prev) => ({ ...prev, isNewsTimelineLoginRequired: checked }))
              }
            />
          </div>

          <div className="setting-group">
            <h3>{t('showcase_settings.branding')}</h3>
            <SettingFieldCard
              icon="siteName"
              title={t('showcase_settings.site_name')}
              description={t('showcase_settings.site_name_description')}
            >
              <input
                type="text"
                value={siteName}
                maxLength={60}
                disabled={saving}
                onChange={(e) => setSiteName(e.target.value)}
              />
            </SettingFieldCard>
            <SettingFieldCard
              icon="palette"
              title={t('showcase_settings.site_palette')}
              description={t('showcase_settings.site_palette_description')}
            >
              <select
                value={sitePalette}
                disabled={saving}
                onChange={(e) => setSitePalette(e.target.value)}
              >
                {PALETTE_NAMES.map((name) => (
                  <option key={name} value={name}>
                    {paletteLabel(name)}
                  </option>
                ))}
              </select>
            </SettingFieldCard>
            <SettingCard
              icon="logo"
              title={t('showcase_settings.logo')}
              description={t('showcase_settings.logo_hint')}
            >
              <div className="setting-card-logo-actions">
                {logoUrl && (
                  <img src={logoUrl} alt={t('showcase_settings.logo_preview')} height={40} />
                )}
                <label className="file-picker">
                  <span className="file-picker-button" aria-hidden="true">
                    {fileName ?? t('showcase_settings.upload_logo')}
                  </span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={saving}
                    aria-label={t('showcase_settings.upload_logo')}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      setFileName(file.name);
                      void upload(file);
                    }}
                  />
                </label>
                {logoUrl && (
                  <button
                    type="button"
                    className="button-secondary"
                    disabled={saving}
                    onClick={() => void removeLogo()}
                  >
                    {t('showcase_settings.remove_logo')}
                  </button>
                )}
              </div>
            </SettingCard>
          </div>

          {error && <p className="error-text">{error}</p>}
          {message && <p className="success-text">{message}</p>}
          <SettingsSaveBar
            status={dirty ? t('settings.unsaved_changes') : t('settings.all_saved')}
            dirty={dirty}
            saving={saving}
            discardLabel={t('common.discard')}
            saveLabel={saving ? t('common.saving') : t('showcase_settings.save_section')}
            onDiscard={discard}
            onSave={() => void save()}
          />
        </>
      )}
    </div>
  );
}
