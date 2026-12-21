import Button from '@/src/components/common/controls/Button/Button';
import FormActions from '@/src/components/common/controls/FormActions/FormActions';
import { SingleSelectPill } from '@/src/components/common/inputs/MultiSelectPill/MultiSelectPill';
import TextInput from '@/src/components/common/inputs/TextInput/TextInput';
import ResponsiveModal from '@/src/components/layout/ResponsiveModal/ResponsiveModal';
import type { Route } from '@keres/shared';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import { type ThemeColors, useTheme } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { typography } from '@/src/theme/tokens';
import { getCommonInputStyles } from '@/src/theme/commonStyles';
import ModalHeader from '@/src/components/layout/ModalHeader/ModalHeader';

export type NavigatorRoutePersistenceMode = 'new' | 'replace';

interface Props {
  visible: boolean;
  mode: NavigatorRoutePersistenceMode;
  routes: Route[];
  suggestedName: string;
  stepCount: number;
  onClose: () => void;
  onConfirm: (value: { name?: string; routeId?: string }) => void;
}

/**
 * Makes the Navigator's only persistence boundary unmistakable. The simulation itself stays
 * untouched until the author names a new Route or selects one to replace and confirms again.
 */
export default function NavigatorRoutePersistenceModal({
  visible,
  mode,
  routes,
  suggestedName,
  stepCount,
  onClose,
  onConfirm,
}: Props) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const input = getCommonInputStyles(colors);
  const [name, setName] = useState(suggestedName);
  const [routeId, setRouteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Only the first route's id is used, and `routes` itself is a fresh array per render of
  // whoever owns it: tracking the array by identity would loop forever.
  const firstRouteId = routes[0]?.id ?? null;
  const [prevFirstRouteId, setPrevFirstRouteId] = useState<string | null | undefined>(undefined);
  const [prevSuggestedName, setPrevSuggestedName] = useState<typeof suggestedName | null>(null);
  const [prevVisible, setPrevVisible] = useState<boolean | null>(null);
  if (
    visible !== prevVisible ||
    firstRouteId !== prevFirstRouteId ||
    suggestedName !== prevSuggestedName
  ) {
    setPrevVisible(visible);
    setPrevFirstRouteId(firstRouteId);
    setPrevSuggestedName(suggestedName);
    if (visible) {
      setName(suggestedName);
      setRouteId(firstRouteId);
      setError(null);
    }
  }

  const routeOptions = useMemo(
    () => routes.map((route) => ({ value: route.id, label: route.name })),
    [routes],
  );
  const submit = () => {
    if (mode === 'new' && !name.trim()) {
      setError(t('route_name_required'));
      return;
    }
    if (mode === 'replace' && !routeId) {
      setError(t('navigator_select_route_to_replace'));
      return;
    }
    onConfirm(mode === 'new' ? { name: name.trim() } : { routeId: routeId! });
  };
  const styles = useThemedStyles(createStyles);

  return (
    <ResponsiveModal visible={visible} onClose={onClose} inset="roomy" maxHeight="86%">
      <ModalHeader
        title={mode === 'new' ? t('navigator_save_as_route') : t('navigator_replace_route')}
      />
      <Text style={styles.description}>
        {t('navigator_route_steps_ready', { count: stepCount })}
      </Text>
      {mode === 'new' ? (
        <View style={styles.field}>
          <Text style={styles.label}>{t('route_name')}</Text>
          <TextInput
            value={name}
            onChangeText={(value) => {
              setName(value);
              setError(null);
            }}
            placeholder={t('route_name_placeholder')}
            style={input.input}
          />
        </View>
      ) : (
        <View style={styles.field}>
          <Text style={styles.label}>{t('navigator_route_to_replace')}</Text>
          <SingleSelectPill
            options={routeOptions}
            value={routeId}
            onValueChange={(value) => {
              setRouteId(value);
              setError(null);
            }}
            placeholder={t('navigator_select_route_to_replace')}
            multiple={false}
            noOptionsText={t('no_routes')}
          />
        </View>
      )}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <FormActions>
        <Button onPress={onClose}>{t('cancel')}</Button>
        <Button onPress={submit}>{t('continue')}</Button>
      </FormActions>
    </ResponsiveModal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    description: { color: colors.textSecondary, lineHeight: 20, marginBottom: 16 },
    field: { marginBottom: 14, paddingHorizontal: 2, paddingVertical: 2 },
    label: { ...typography.bodyLarge, color: colors.text, marginBottom: 5 },
    error: { color: colors.error, fontSize: 13, marginTop: 5 },
  });
