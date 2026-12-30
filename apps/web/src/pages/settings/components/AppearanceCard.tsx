import { useTranslation } from 'react-i18next';
import { PALETTE_NAMES, paletteLabel } from '@/theme/theme';
import { useTheme } from '@/theme/ThemeProvider';
import { SettingFieldCard } from './SettingCard';

/**
 * The panel's palette.
 *
 * The colours in `styles.css` were always a copy of the app's `default` palette; now that the
 * palettes live in `@keres/shared`, the panel can use any of them. The choice is kept in
 * `localStorage`, per browser - it is a preference of whoever is looking, not server
 * configuration, so none of it goes to the API and there is nothing to save: every change
 * here applies at once, which the card says out loud.
 */
export function AppearanceCard() {
  const { t } = useTranslation('admin');
  const { palette, setPalette, preference, setPreference } = useTheme();
  const options = ['system', 'light', 'dark'] as const;

  return (
    <div className="form-card">
      <h2>{t('appearance.title')}</h2>
      <p className="hint">{t('appearance.applies_immediately')}</p>

      <div className="setting-group">
        <SettingFieldCard
          icon="theme"
          title={t('appearance.theme_label')}
          description={preference === 'system' ? t('appearance.following_system') : undefined}
        >
          <div className="segmented" role="group">
            {options.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={preference === option}
                onClick={() => setPreference(option)}
              >
                {t(`appearance.theme_options.${option}`)}
              </button>
            ))}
          </div>
        </SettingFieldCard>
        <SettingFieldCard icon="palette" title={t('appearance.palette')}>
          <select value={palette} onChange={(e) => setPalette(e.target.value)}>
            {PALETTE_NAMES.map((name) => (
              <option key={name} value={name}>
                {paletteLabel(name)}
              </option>
            ))}
          </select>
        </SettingFieldCard>
      </div>

      <div className="appearance-preview" aria-hidden="true">
        <div className="appearance-preview-sidebar">
          <span />
          <span className="active" />
          <span />
        </div>
        <div className="appearance-preview-main">
          <span className="appearance-preview-title" />
          <span className="appearance-preview-button" />
          <span className="appearance-preview-card" />
        </div>
      </div>
    </div>
  );
}
