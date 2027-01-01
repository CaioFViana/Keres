import { MAX_VISIBLE_SERIES } from './presenceMatrixConstants';
import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import MultiSelectPill from '@/src/components/common/inputs/MultiSelectPill/MultiSelectPill';
import { useStoryVocabulary } from '@/src/hooks/vocabulary/useStoryVocabulary';
import { useTheme } from '@/src/theme';

interface PresenceMatrixControlsProps {
  kind: 'character' | 'item';
  characters: { id: string; name: string }[];
  items: { id: string; name: string }[];
  /** Character series selection (character kind) and its change handler, already capped. */
  ids: string[];
  onIdsChange: (next: string[]) => void;
  characterColorOf: (id: string) => string | undefined;
  /** Item series selection (item kind) and its change handler, already capped. */
  itemIds: string[];
  onItemIdsChange: (next: string[]) => void;
  itemColorOf: (id: string) => string | undefined;
  /** The chapter pill's options and selection, as the timeline's. */
  chapterOptions: { label: string; value: string; color?: string }[];
  effectiveChapterIds: string[];
  shownChapterCount: number;
  /** `null` re-selects every shown chapter (add all); an empty list deselects them all. */
  onChapterIdsChange: (next: string[] | null) => void;
  /** Every available series is already on show: the bulk button compacts instead of adding. */
  isCompleteView: boolean;
  onBulkAction: () => void;
  /** Clears the series selection of the kind on show (characters or items). */
  onDeselectAllSeries: () => void;
  hasEvents: boolean;
  includeEvents: boolean;
  onToggleEvents: () => void;
  seriesCount: number;
  sceneCount: number;
}

/**
 * The matrix viewer's controls: who is on show (characters or items), which chapters the
 * columns cover, and the events and compact-view choices. Kept apart from the viewer content
 * it feeds, which owns the canvas, the layout and the order modal.
 */
const PresenceMatrixControls: React.FC<PresenceMatrixControlsProps> = ({
  kind,
  characters,
  items,
  ids,
  onIdsChange,
  characterColorOf,
  itemIds,
  onItemIdsChange,
  itemColorOf,
  chapterOptions,
  effectiveChapterIds,
  shownChapterCount,
  onChapterIdsChange,
  isCompleteView,
  onBulkAction,
  onDeselectAllSeries,
  hasEvents,
  includeEvents,
  onToggleEvents,
  seriesCount,
  sceneCount,
}) => {
  const { t } = useTranslation();
  const { term } = useStoryVocabulary();
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        bulkActions: {
          flexDirection: 'row',
          justifyContent: 'flex-end',
          gap: 12,
          paddingHorizontal: 12,
          paddingBottom: 8,
        },
        bulkAction: { paddingVertical: 5 },
        bulkActionText: { color: colors.primary, fontSize: 13, fontWeight: '700' },
        bulkHint: {
          color: colors.textSecondary,
          fontSize: 12,
          paddingHorizontal: 12,
          paddingBottom: 8,
        },
        matrixMeta: {
          color: colors.textSecondary,
          fontSize: 12,
          paddingHorizontal: 12,
          paddingBottom: 8,
        },
      }),
    [colors],
  );
  const triggerStyle = { marginHorizontal: 8, marginTop: 10, minHeight: 42, paddingVertical: 5 };

  return (
    <>
      {kind === 'character' && (
        <MultiSelectPill
          options={characters.map((character) => ({
            label: character.name,
            value: character.id,
            color: ids.includes(character.id) ? characterColorOf(character.id) : undefined,
          }))}
          selectedValues={ids}
          onSelectionChange={onIdsChange}
          maxSelections={MAX_VISIBLE_SERIES}
          placeholder={term('Character', true)}
          searchPlaceholder={t('search')}
          selectionSummary={
            isCompleteView ? t('presence_matrix_selected_all', { count: ids.length }) : undefined
          }
          triggerStyle={triggerStyle}
          noOptionsText={t('no_characters_found')}
        />
      )}
      {kind === 'item' && (
        <MultiSelectPill
          options={items.map((entry) => ({
            label: entry.name,
            value: entry.id,
            color: itemIds.includes(entry.id) ? itemColorOf(entry.id) : undefined,
          }))}
          selectedValues={itemIds}
          onSelectionChange={onItemIdsChange}
          maxSelections={MAX_VISIBLE_SERIES}
          placeholder={term('Item', true)}
          searchPlaceholder={t('search')}
          selectionSummary={
            isCompleteView
              ? t('presence_matrix_selected_all', { count: itemIds.length })
              : undefined
          }
          triggerStyle={triggerStyle}
          noOptionsText={t('no_items_found')}
        />
      )}
      <MultiSelectPill
        options={chapterOptions}
        selectedValues={effectiveChapterIds}
        onSelectionChange={onChapterIdsChange}
        placeholder={term('Chapter', true)}
        searchPlaceholder={t('search')}
        selectionSummary={
          shownChapterCount > 0 && effectiveChapterIds.length === shownChapterCount
            ? t('presence_matrix_all_chapters')
            : undefined
        }
        triggerStyle={triggerStyle}
        noOptionsText={t('no_chapters_available')}
        testID="presence-chapter-filter"
      />
      <View style={styles.bulkActions}>
        {/*
          Only offered when the story has an event. The matrix answers "who is present as the story
          is told"; folding in eras makes it answer two questions at once, so it is a choice rather
          than a default.
        */}
        {hasEvents && (
          <TouchableOpacity
            style={styles.bulkAction}
            onPress={onToggleEvents}
            testID="toggle-matrix-events"
          >
            <Text style={styles.bulkActionText}>
              {includeEvents ? t('presence_matrix_hide_events') : t('presence_matrix_show_events')}
            </Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          style={styles.bulkAction}
          onPress={onDeselectAllSeries}
          testID="deselect-all-series"
        >
          <Text style={styles.bulkActionText}>{t('presence_matrix_deselect_all')}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.bulkAction} onPress={onBulkAction}>
          <Text style={styles.bulkActionText}>
            {isCompleteView
              ? t('presence_matrix_show_compact', { count: MAX_VISIBLE_SERIES })
              : t('presence_matrix_add_all')}
          </Text>
        </TouchableOpacity>
      </View>
      {/* Chapters get the same pair as the series: deselect all, then add all back. */}
      <View style={styles.bulkActions}>
        <TouchableOpacity
          style={styles.bulkAction}
          onPress={() => onChapterIdsChange([])}
          testID="deselect-all-chapters"
        >
          <Text style={styles.bulkActionText}>{t('presence_matrix_deselect_all_chapters')}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.bulkAction}
          onPress={() => onChapterIdsChange(null)}
          testID="add-all-chapters"
        >
          <Text style={styles.bulkActionText}>{t('presence_matrix_add_all_chapters')}</Text>
        </TouchableOpacity>
      </View>
      {isCompleteView && (
        <Text style={styles.bulkHint}>{t('presence_matrix_complete_view_hint')}</Text>
      )}
      <Text style={styles.matrixMeta}>
        {t('presence_matrix_context', { series: seriesCount, scenes: sceneCount })}
      </Text>
    </>
  );
};

export default PresenceMatrixControls;
