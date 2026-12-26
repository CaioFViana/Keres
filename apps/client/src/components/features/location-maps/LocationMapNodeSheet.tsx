import Button from '@/src/components/common/controls/Button/Button';
import ColorPickerInput from '@/src/components/common/inputs/ColorPickerInput/ColorPickerInput';
import IconPickerInput from '@/src/components/common/inputs/IconPickerInput/IconPickerInput';
import MultiSelectPill, {
  SingleSelectPill,
} from '@/src/components/common/inputs/MultiSelectPill/MultiSelectPill';
import {
  CanvasEntitySummaryCard,
  CanvasNodeSheet,
  getCanvasNodeSheetStyles,
} from '@/src/components/features/canvas/CanvasNodeSheet';
import { Ionicons } from '@expo/vector-icons';
import { MAP_ICON_OPTIONS } from '@keres/shared';
import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useTheme, type ThemeColors } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { getCommonCardStyles } from '@/src/theme/commonStyles';
import type { BoardEntitySummary } from '@keres/shared';
import type {
  LocationMapChildRelation,
  LocationMapParentRelation,
} from '@/src/utils/location-map/locationMapRelations';

export interface LocationMapNodeConnection {
  relationId: string;
  otherLocationId: string;
  otherName: string;
}

interface Props {
  name: string;
  /** The location's description, loaded without leaving the map. */
  summary?: BoardEntitySummary | null;
  icon: string;
  color: string;
  /** The `contains` relation that makes this location a child (its parent), if any. */
  parent: LocationMapParentRelation | null;
  /** The `contains` relations that make this location a parent (its children). */
  childLocations: LocationMapChildRelation[];
  connections: LocationMapNodeConnection[];
  /** Locations that can still become this one's parent (no cycle, not already the parent). */
  parentCandidates: { id: string; name: string }[];
  /** Locations that can still become this one's child (no cycle, not already a child). */
  childCandidates: { id: string; name: string }[];
  /** Locations that can still be connected to this one (no `connected_to` yet). */
  connectCandidates: { id: string; name: string }[];
  canEdit: boolean;
  destinationMapId?: string | null;
  destinationUnavailable: boolean;
  destinationOptions: { label: string; value: string }[];
  onChangeIcon: (icon: string) => void;
  onChangeColor: (color: string) => void;
  onSetParent: (locationId: string) => void;
  onRemoveParent: () => void;
  onAddChild: (locationId: string) => void;
  onRemoveRelation: (relationId: string) => void;
  onAddConnection: (locationId: string) => void;
  onRemoveConnection: (relationId: string) => void;
  onRemoveNode: () => void;
  onChangeDestination: (mapId: string | null) => void;
  onCreateDestination: () => void;
  onOpenDestination: () => void;
  onOpenLocation: () => void;
  onClose: () => void;
}

/**
 * Sheet for a location point: edit its icon/colour, manage its real structure relations (parent,
 * children and connections - the same relations the Location Relation manager owns) and remove
 * the point from the map.
 */
const LocationMapNodeSheet: React.FC<Props> = ({
  name,
  summary,
  icon,
  color,
  parent,
  childLocations,
  connections,
  parentCandidates,
  childCandidates,
  connectCandidates,
  canEdit,
  destinationMapId,
  destinationUnavailable,
  destinationOptions,
  onChangeIcon,
  onChangeColor,
  onSetParent,
  onRemoveParent,
  onAddChild,
  onRemoveRelation,
  onAddConnection,
  onRemoveConnection,
  onRemoveNode,
  onChangeDestination,
  onCreateDestination,
  onOpenDestination,
  onOpenLocation,
  onClose,
}) => {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const cardStyles = useMemo(() => getCommonCardStyles(colors), [colors]);

  const styles = useThemedStyles(createStyles);

  const relationRow = (relationId: string, label: string, onRemove: (() => void) | undefined) => (
    <View key={relationId} style={styles.item}>
      <Text style={styles.itemText}>{label}</Text>
      {canEdit && onRemove && (
        <TouchableOpacity onPress={onRemove} accessibilityLabel={t('delete')}>
          <Ionicons name="close-circle" size={18} color={colors.error} />
        </TouchableOpacity>
      )}
    </View>
  );

  return (
    <CanvasNodeSheet
      title={name}
      open={{ label: t('location_map_open_location'), onPress: onOpenLocation }}
      onClose={onClose}
    >
      {summary && (
        <CanvasEntitySummaryCard title={t('location_map_location_summary')} summary={summary} />
      )}

      {canEdit && (
        <>
          <Text style={styles.section}>{t('location_map_node_icon')}</Text>
          <IconPickerInput
            currentIcon={icon}
            onSelectIcon={onChangeIcon}
            placeholder={t('location_map_node_icon')}
            iconOptions={MAP_ICON_OPTIONS as readonly (keyof typeof Ionicons.glyphMap)[]}
          />
          <Text style={styles.section}>{t('location_map_node_color')}</Text>
          <ColorPickerInput
            currentColor={color}
            onSelectColor={onChangeColor}
            placeholder={t('location_map_node_color')}
            style={styles.colorMarging}
          />
        </>
      )}

      <View style={cardStyles.cardContainer}>
        <Text style={[cardStyles.cardText, styles.cardTitle]}>{t('location_map_destination')}</Text>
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
          destinationUnavailable ? (
            <Text style={styles.hint}>{t('location_map_destination_unavailable')}</Text>
          ) : (
            <Button style={styles.destinationAction} onPress={onOpenDestination}>
              {t('location_map_open_destination')}
            </Button>
          )
        ) : canEdit ? (
          <Button style={styles.destinationAction} onPress={onCreateDestination}>
            {t('location_map_create_destination')}
          </Button>
        ) : (
          <Text style={styles.hint}>{t('location_map_destination_none')}</Text>
        )}
      </View>

      <View style={cardStyles.cardContainer}>
        <Text style={[cardStyles.cardText, styles.cardTitle]}>{t('parent_location')}</Text>
        {parent ? (
          relationRow(parent.relationId, parent.name, canEdit ? onRemoveParent : undefined)
        ) : (
          <Text style={styles.hint}>{t('no_parent_location')}</Text>
        )}
        {canEdit && parentCandidates.length > 0 && (
          <MultiSelectPill
            options={parentCandidates.map((candidate) => ({
              label: candidate.name,
              value: candidate.id,
            }))}
            selectedValues={[]}
            onSelectionChange={(values) => {
              const next = values[0];
              if (next) onSetParent(next);
            }}
            singleSelect
            placeholder={t('set_parent')}
            noOptionsText={t('no_locations_available')}
          />
        )}
      </View>

      <View style={cardStyles.cardContainer}>
        <Text style={[cardStyles.cardText, styles.cardTitle]}>{t('child_locations')}</Text>
        {childLocations.length === 0 ? (
          <Text style={styles.hint}>{t('no_child_locations')}</Text>
        ) : (
          childLocations.map((child) =>
            relationRow(
              child.relationId,
              child.name,
              canEdit ? () => onRemoveRelation(child.relationId) : undefined,
            ),
          )
        )}
        {canEdit && childCandidates.length > 0 && (
          <MultiSelectPill
            options={childCandidates.map((candidate) => ({
              label: candidate.name,
              value: candidate.id,
            }))}
            selectedValues={[]}
            onSelectionChange={(values) => {
              const next = values[0];
              if (next) onAddChild(next);
            }}
            singleSelect
            placeholder={t('add_child_location')}
            noOptionsText={t('no_locations_available')}
          />
        )}
      </View>

      <View style={cardStyles.cardContainer}>
        <Text style={[cardStyles.cardText, styles.cardTitle]}>{t('connected_locations')}</Text>
        {connections.length === 0 ? (
          <Text style={styles.hint}>{t('no_connected_locations')}</Text>
        ) : (
          connections.map((connection) =>
            relationRow(
              connection.relationId,
              connection.otherName,
              canEdit ? () => onRemoveConnection(connection.relationId) : undefined,
            ),
          )
        )}
        {canEdit && connectCandidates.length > 0 && (
          <MultiSelectPill
            options={connectCandidates.map((candidate) => ({
              label: candidate.name,
              value: candidate.id,
            }))}
            selectedValues={[]}
            onSelectionChange={(values) => {
              const next = values[0];
              if (next) onAddConnection(next);
            }}
            singleSelect
            placeholder={t('add_connection')}
            noOptionsText={t('no_locations_available')}
          />
        )}
      </View>

      {canEdit && (
        <Button onPress={onRemoveNode} style={styles.removeButton}>
          {t('location_map_remove_node')}
        </Button>
      )}
    </CanvasNodeSheet>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    ...getCanvasNodeSheetStyles(colors),
    destinationAction: { marginTop: 12 },
    colorMarging: { marginBottom: 20 },
  });

export default LocationMapNodeSheet;
