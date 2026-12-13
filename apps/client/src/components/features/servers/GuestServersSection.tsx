import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Button from '@/src/components/common/controls/Button/Button';
import TextInput from '@/src/components/common/inputs/TextInput/TextInput';
import ThemedText from '@/src/components/common/display/ThemedText/ThemedText';
import type { GuestServerSelect } from '@/src/db/schemas/guestServers';
import { AppAlert } from '@/src/state/ui/AppAlert';
import { type ThemeColors, useTheme } from '@/src/theme';
import { serverDisplayName } from '@/src/utils/auth/defaultServer';

/** Why an address could not be saved as a visit: the wording to show, and the server it is about, when it has one. */
export interface GuestServerAddError {
  key: string;
  server?: string;
}

interface GuestServersSectionProps {
  guests: GuestServerSelect[];
  /** Whether a new visit may be added here: the same gate as adding an account server by address. */
  canAdd: boolean;
  /** Saves a visit from the typed address or link; `null` when saved, the wording when not. */
  onAdd: (text: string) => Promise<GuestServerAddError | null>;
  onRemove: (guestServerId: string) => void | Promise<void>;
}

/**
 * The servers this device only visits, under Server management's own servers: each one named, badged as a
 * visit, and removable here - removing it only forgets the address on this device. Adding one asks for a
 * server address (a showcase link to it is read the same way) behind a button, so the section stays a
 * short list until it is opened. With nothing visited and nothing to add, the section is not there at all.
 */
const GuestServersSection: React.FC<GuestServersSectionProps> = ({
  guests,
  canAdd,
  onAdd,
  onRemove,
}) => {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [formOpen, setFormOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<GuestServerAddError | null>(null);

  if (guests.length === 0 && !canAdd) return null;

  const confirmRemove = (guest: GuestServerSelect) => {
    const name = serverDisplayName(guest, t);
    AppAlert.alert(
      t('guest_server_remove_title'),
      t('guest_server_remove_message', { server: name }),
      [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('remove'),
          style: 'destructive',
          onPress: () => void onRemove(guest.id),
        },
      ],
    );
  };

  const submit = async () => {
    setBusy(true);
    try {
      const failure = await onAdd(text);
      if (failure) {
        setError(failure);
        return;
      }
      setText('');
      setError(null);
      setFormOpen(false);
    } catch {
      setError({ key: 'failed_to_save_server' });
    } finally {
      setBusy(false);
    }
  };

  const closeForm = () => {
    setFormOpen(false);
    setError(null);
  };

  return (
    <View>
      {guests.length > 0 || formOpen ? (
        <ThemedText tone="secondary" style={styles.sectionTitle} testID="guest-servers-title">
          {t('guest_servers_title')}
        </ThemedText>
      ) : null}

      {guests.map((guest) => {
        const name = serverDisplayName(guest, t);
        return (
          <View key={guest.id} style={styles.card} testID={`guest-server-${guest.id}`}>
            <View style={styles.body}>
              <View style={styles.titleRow}>
                <Text style={styles.name} numberOfLines={1}>
                  {name}
                </Text>
                <Text style={styles.badge} testID="guest-server-badge">
                  {t('guest_server_badge')}
                </Text>
              </View>
              <Text style={styles.url} numberOfLines={1}>
                {guest.url}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => confirmRemove(guest)}
              accessibilityRole="button"
              accessibilityLabel={t('guest_server_remove_label', { server: name })}
              testID={`guest-server-remove-${guest.id}`}
              style={styles.removeButton}
            >
              <Ionicons name="trash-outline" size={20} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>
        );
      })}

      {canAdd && formOpen ? (
        <View style={styles.form}>
          <TextInput
            value={text}
            onChangeText={setText}
            onSubmitEditing={() => void submit()}
            suppressInteractionBorder
            style={{ borderColor: colors.border, marginHorizontal: 4, width: 'auto' }}
            placeholder={t('guest_server_url_placeholder')}
            accessibilityLabel={t('guest_server_url_label')}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="go"
            testID="guest-server-url-input"
          />
          {error ? (
            <Text style={styles.errorText} testID="guest-server-error">
              {error.server ? t(error.key, { server: error.server }) : t(error.key)}
            </Text>
          ) : null}
          <View style={styles.actions}>
            <Button
              onPress={() => void submit()}
              disabled={busy || !text.trim()}
              testID="guest-server-save"
            >
              {t('save')}
            </Button>
            <Button variant="secondary" onPress={closeForm} testID="guest-server-cancel-add">
              {t('cancel')}
            </Button>
          </View>
        </View>
      ) : null}

      {canAdd && !formOpen ? (
        <Button
          variant="secondary"
          icon="eye-outline"
          onPress={() => setFormOpen(true)}
          testID="add-guest-server"
        >
          {t('guest_server_add')}
        </Button>
      ) : null}
    </View>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    sectionTitle: { marginBottom: 8, fontWeight: '600' },
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      padding: 15,
      marginBottom: 10,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.card,
    },
    body: { flex: 1, minWidth: 0, gap: 3 },
    titleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
    name: { flexShrink: 1, fontSize: 18, fontWeight: 'bold', color: colors.text },
    badge: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.onPrimary,
      backgroundColor: colors.primary,
      borderRadius: 10,
      paddingHorizontal: 8,
      paddingVertical: 2,
      overflow: 'hidden',
    },
    url: { fontSize: 14, color: colors.textSecondary },
    removeButton: { padding: 6 },
    form: { gap: 10 },
    errorText: { fontSize: 13, color: colors.error },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  });

export default GuestServersSection;
