import Button from '@/src/components/common/controls/Button/Button';
import ColorPickerInput from '@/src/components/common/inputs/ColorPickerInput/ColorPickerInput';
import TextInput from '@/src/components/common/inputs/TextInput/TextInput';
import IconPickerInput from '@/src/components/common/inputs/IconPickerInput/IconPickerInput';
import { SingleSelectPill } from '@/src/components/common/inputs/MultiSelectPill/MultiSelectPill';
import ModalHeader from '@/src/components/layout/ModalHeader/ModalHeader';
import ResponsiveModal from '@/src/components/layout/ResponsiveModal/ResponsiveModal';
import type { Ionicons } from '@expo/vector-icons';
import {
  MAP_ICON_OPTIONS,
  MAX_LOCATION_MAP_NOTE_LENGTH,
  MAX_LOCATION_MAP_TITLE_LENGTH,
} from '@keres/shared';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { ThemeColors } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { space } from '@/src/theme/tokens';

/** Keeps focus rings and input borders inside the rounded ResponsiveModal surface. */
export const LOCATION_MAP_MARKER_SHEET_INNER_PADDING = 2;
export const LOCATION_MAP_MARKER_SHEET_HORIZONTAL_INSET = 20;

interface Props {
  title: string;
  note?: string | null;
  icon: string;
  color: string;
  destinationMapId?: string | null;
  /** Kept for callers that still provide the resolved name; the selector already displays it. */
  destinationUnavailable: boolean;
  destinationOptions: { label: string; value: string }[];
  canEdit: boolean;
  onChange: (changes: {
    title?: string;
    note?: string | null;
    icon?: string;
    color?: string;
  }) => void;
  onCreateDestination: () => void;
  onOpenDestination: () => void;
  onClearDestination: () => void;
  onChangeDestination: (mapId: string | null) => void;
  onRemove: () => void;
  onClose: () => void;
}

/** Editor for a free, story-owned marker. Unlike a location point it has no entity behind it. */
const LocationMapMarkerSheet: React.FC<Props> = ({
  title,
  note,
  icon,
  color,
  destinationMapId,
  destinationUnavailable,
  destinationOptions,
  canEdit,
  onChange,
  onCreateDestination,
  onOpenDestination,
  onClearDestination,
  onChangeDestination,
  onRemove,
  onClose,
}) => {
  const { t } = useTranslation();
  const styles = useThemedStyles(createStyles);
  return (
    <ResponsiveModal
      visible
      onClose={onClose}
      placement="adaptive"
      tone="raised"
      contentStyle={styles.sheet}
    >
      <View style={styles.header}>
        <ModalHeader title={t('location_map_marker')} onClose={onClose} />
      </View>
      <ScrollView
        testID="location-map-marker-sheet-scroll"
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.label}>{t('name')}</Text>
        <TextInput
          value={title}
          editable={canEdit}
          onChangeText={(value) => onChange({ title: value })}
          maxLength={MAX_LOCATION_MAP_TITLE_LENGTH}
          style={styles.input}
        />
        <Text style={styles.label}>{t('location_map_marker_note')}</Text>
        <TextInput
          value={note ?? ''}
          editable={canEdit}
          multiline
          onChangeText={(value) => onChange({ note: value || null })}
          maxLength={MAX_LOCATION_MAP_NOTE_LENGTH}
          style={[styles.input, styles.note]}
        />
        {canEdit && (
          <>
            <Text style={styles.label}>{t('location_map_node_icon')}</Text>
            <IconPickerInput
              currentIcon={icon}
              onSelectIcon={(value) => onChange({ icon: value })}
              placeholder={t('location_map_node_icon')}
              iconOptions={MAP_ICON_OPTIONS as readonly (keyof typeof Ionicons.glyphMap)[]}
            />
            <Text style={styles.label}>{t('location_map_node_color')}</Text>
            <ColorPickerInput
              currentColor={color}
              onSelectColor={(value) => onChange({ color: value })}
              placeholder={t('location_map_node_color')}
            />
          </>
        )}
        <Text style={styles.label}>{t('location_map_destination')}</Text>
        {canEdit && (
          <SingleSelectPill
            options={destinationOptions}
            value={destinationMapId ?? ''}
            onValueChange={(value) => onChangeDestination(value || null)}
            placeholder={t('location_map_destination_none')}
            multiple={false}
            allowDeselect
            noOptionsText={t('no_maps_available')}
          />
        )}
        {destinationMapId ? (
          <>
            {destinationUnavailable && (
              <Text style={styles.hint}>{t('location_map_destination_unavailable')}</Text>
            )}
            <View testID="location-map-marker-destination-actions" style={styles.actionGroup}>
              {!destinationUnavailable && (
                <Button onPress={onOpenDestination}>{t('location_map_open_destination')}</Button>
              )}
              {canEdit && (
                <Button onPress={onClearDestination}>{t('location_map_clear_destination')}</Button>
              )}
            </View>
          </>
        ) : canEdit ? (
          <View testID="location-map-marker-empty-destination-actions" style={styles.actionGroup}>
            <Button onPress={onCreateDestination}>{t('location_map_create_destination')}</Button>
            <Button onPress={onRemove} style={styles.removeInGroup}>
              {t('location_map_remove_marker')}
            </Button>
          </View>
        ) : (
          <Text style={styles.hint}>{t('location_map_destination_none')}</Text>
        )}
        {canEdit && destinationMapId && (
          <Button onPress={onRemove} style={styles.remove}>
            {t('location_map_remove_marker')}
          </Button>
        )}
      </ScrollView>
    </ResponsiveModal>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    sheet: { maxHeight: '78%' },
    scroll: { flexShrink: 1 },
    scrollContent: {
      paddingHorizontal:
        LOCATION_MAP_MARKER_SHEET_HORIZONTAL_INSET + LOCATION_MAP_MARKER_SHEET_INNER_PADDING,
      paddingTop: LOCATION_MAP_MARKER_SHEET_INNER_PADDING,
      paddingBottom: 24,
    },
    // The sheet has no padding of its own: the header and the scroll body each lay out their inset.
    header: {
      paddingHorizontal: LOCATION_MAP_MARKER_SHEET_HORIZONTAL_INSET,
      paddingTop: space.xl,
      paddingBottom: space.md,
    },
    label: { color: colors.text, fontSize: 13, fontWeight: '700', marginTop: 14, marginBottom: 6 },
    input: {
      borderWidth: 1,
      borderColor: colors.border,
      color: colors.text,
      borderRadius: 8,
      padding: 10,
    },
    note: { minHeight: 96, textAlignVertical: 'top' },
    hint: { color: colors.textSecondary, marginTop: 8 },
    actionGroup: { gap: 8, marginTop: 8 },
    remove: { backgroundColor: colors.error, marginTop: 20 },
    removeInGroup: { backgroundColor: colors.error },
  });

export default LocationMapMarkerSheet;
