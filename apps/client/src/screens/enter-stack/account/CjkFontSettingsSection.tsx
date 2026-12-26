import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Button from '@/src/components/common/controls/Button/Button';
import SettingsGroup from '@/src/components/features/app/SettingsGroup';
import SettingsRow from '@/src/components/features/app/SettingsRow';
import {
  CJK_PACK_SIZE_LABEL,
  cjkPackState,
  deleteCjkPack,
  downloadCjkPack,
} from '@/src/services/platform-web/cjkFontPack';
import { useNotificationStore } from '@/src/state/ui/notificationStore';
import { AppAlert } from '@/src/state/ui/AppAlert';
import { fireAndLog } from '@/src/utils/logging/fireAndLog';

/**
 * The downloadable CJK serif for PDF exports (app-private fonts dir on native, in memory on web),
 * managed here instead of hiding inside the export flow. Its own section because the pack state
 * and its install/delete flow belong to this one row.
 */
const CjkFontSettingsSection = () => {
  const { t } = useTranslation();
  const showNotification = useNotificationStore((state) => state.showNotification);
  const [cjkPack, setCjkPack] = useState<'missing' | 'ready' | 'working'>('missing');

  useEffect(() => {
    fireAndLog(
      cjkPackState().then((state) => setCjkPack(state)),
      'cjkPackState',
    );
  }, []);

  const handleInstall = async () => {
    setCjkPack('working');
    showNotification(t('export_manuscript_cjk_downloading', { size: CJK_PACK_SIZE_LABEL }), 'info');
    try {
      await downloadCjkPack();
      setCjkPack('ready');
      showNotification(t('export_manuscript_cjk_ready'), 'success');
    } catch (error) {
      setCjkPack('missing');
      showNotification(
        t('export_manuscript_cjk_failed', {
          reason: (error as Error)?.message ?? 'unknown error',
        }),
        'error',
      );
    }
  };

  const handleDelete = () => {
    AppAlert.alert(t('settings_cjk_delete_title'), t('settings_cjk_delete_message'), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('settings_cjk_delete'),
        style: 'destructive',
        onPress: async () => {
          await deleteCjkPack();
          setCjkPack('missing');
          showNotification(t('settings_cjk_deleted'), 'success');
        },
      },
    ]);
  };

  return (
    <SettingsGroup title={t('settings_section_exports')}>
      <SettingsRow
        icon="text-outline"
        label={t('settings_cjk_title')}
        hint={
          cjkPack === 'ready'
            ? t('settings_cjk_installed', { size: CJK_PACK_SIZE_LABEL })
            : t('settings_cjk_missing')
        }
        control={
          cjkPack === 'ready' ? (
            <Button onPress={handleDelete}>{t('settings_cjk_delete')}</Button>
          ) : (
            <Button onPress={handleInstall} disabled={cjkPack === 'working'}>
              {t('settings_cjk_install')}
            </Button>
          )
        }
      />
    </SettingsGroup>
  );
};

export default CjkFontSettingsSection;
