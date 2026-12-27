import FormActions from '@/src/components/common/controls/FormActions/FormActions';
import Button from '@/src/components/common/controls/Button/Button';
import { SingleSelectPill } from '@/src/components/common/inputs/MultiSelectPill/MultiSelectPill';
import ResponsiveModal from '@/src/components/layout/ResponsiveModal/ResponsiveModal';
import type { PackVisibility } from '@keres/shared';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import type { ThemeColors } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { typography } from '@/src/theme/tokens';
import ModalHeader from '@/src/components/layout/ModalHeader/ModalHeader';
import { serverDisplayName } from '@/src/utils/auth/defaultServer';

/**
 * Sharing a pack: which server, and whether it goes on that server's public showcase.
 *
 * One modal with both questions rather than two alerts in sequence. They are genuinely separate
 * decisions - reaching your own devices and your collaborators is not the same act as putting a
 * pack on a page anyone can read - but they are decided together, and a second dialog appearing
 * after the first was answered gives no way back to the first without starting over.
 *
 * A `Select` rather than one alert button per server, for the reason the example stories screen
 * already gives: a dropdown keeps its shape as the list grows, while an alert becomes an
 * ever-taller column of buttons.
 */

export interface ShareTarget {
  id: string;
  name: string | null;
  url: string;
}

interface SharePackModalProps {
  visible: boolean;
  packName: string;
  servers: ShareTarget[];
  onCancel: () => void;
  onConfirm: (serverId: string, visibility: PackVisibility) => void;
}

const SharePackModal: React.FC<SharePackModalProps> = ({
  visible,
  packName,
  servers,
  onCancel,
  onConfirm,
}) => {
  const { t } = useTranslation();

  const [serverId, setServerId] = useState<string | null>(null);
  const [visibility, setVisibility] = useState<PackVisibility>('private');

  /**
   * Nothing to choose when there is one server, so it is chosen.
   *
   * A primitive, and the effect below depends on it rather than on `servers`: an array prop is a
   * new array on every render of whoever owns it, and an effect keyed on that would reset the
   * answers underneath somebody in the middle of giving them.
   */
  const onlyServerId = servers.length === 1 ? servers[0].id : null;

  const [prevVisible, setPrevVisible] = useState<boolean | null>(null);
  const [prevOnlyServerId, setPrevOnlyServerId] = useState<string | null | undefined>(undefined);
  if (visible !== prevVisible || onlyServerId !== prevOnlyServerId) {
    setPrevVisible(visible);
    setPrevOnlyServerId(onlyServerId);
    // Private every time it opens, never the last answer: a pack going public is a deliberate act,
    // and inheriting that from the previous share would make it an accident.
    setVisibility('private');
    setServerId(onlyServerId);
  }

  const styles = useThemedStyles(createStyles);

  return (
    <ResponsiveModal visible={visible} onClose={onCancel} inset="roomy" maxHeight="86%">
      <ModalHeader title={t('packs_share_title')} />
      <Text style={styles.subtitle}>{t('packs_share_message', { name: packName })}</Text>

      <View style={styles.formGroup}>
        <Text style={styles.label}>{t('packs_share_server_label')}</Text>
        <SingleSelectPill
          options={servers.map((server) => ({
            label: serverDisplayName(server, t),
            value: server.id,
          }))}
          value={serverId}
          onValueChange={setServerId}
          placeholder={t('packs_browse_choose_server')}
          noOptionsText={t('no_servers_available')}
          multiple={false}
        />
      </View>

      <View style={styles.formGroup}>
        <Text style={styles.label}>{t('packs_share_visibility_label')}</Text>
        <SingleSelectPill
          options={[
            { label: t('packs_visibility_private'), value: 'private' },
            { label: t('packs_visibility_public'), value: 'public' },
          ]}
          value={visibility}
          onValueChange={(value) => value && setVisibility(value as PackVisibility)}
          multiple={false}
        />
        <Text style={styles.hint}>{t('packs_visibility_message')}</Text>
      </View>

      <FormActions>
        <Button onPress={onCancel}>{t('cancel')}</Button>
        <Button
          onPress={() => serverId && onConfirm(serverId, visibility)}
          disabled={!serverId}
          testID="confirm-share-pack"
        >
          {t('packs_share_confirm')}
        </Button>
      </FormActions>
    </ResponsiveModal>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    subtitle: {
      fontSize: 14,
      color: colors.textSecondary,
      marginBottom: 20,
      textAlign: 'center',
    },
    formGroup: { marginBottom: 15 },
    label: { ...typography.bodyLarge, color: colors.text, marginBottom: 5 },
    hint: { fontSize: 12, color: colors.textSecondary, marginTop: 6, lineHeight: 17 },
    buttonContainer: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: 20,
      paddingHorizontal: '3%',
    },
  });

export default SharePackModal;
