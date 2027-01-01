import MultiSelectPill from '@/src/components/common/inputs/MultiSelectPill/MultiSelectPill';
import type { StoryTimelineCanvasHandle } from '@/src/components/features/story-timeline/StoryTimelineCanvas';
import StoryTimelineCanvas from '@/src/components/features/story-timeline/StoryTimelineCanvas';
import StoryTimelineSheets from '@/src/components/features/story-timeline/StoryTimelineSheets';
import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import { useStoryTimeline } from '@/src/hooks/story/useStoryTimeline';
import { useTheme } from '@/src/theme';
import { Ionicons } from '@expo/vector-icons';
import { buildChapterColors } from '@keres/shared/graphs/story/storyGraphLayout';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { LoadingIndicator } from '@/src/components/common/feedback/LoadingIndicator/LoadingIndicator';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import type { NarrativeElementsStackParamList } from '@/src/navigation/drawer/MainSystemDrawer';
import { useStoryVocabulary } from '@/src/hooks/vocabulary/useStoryVocabulary';

const StoryTimelineScreen = () => {
  useBackButtonHandler({ showWebBackButton: true });
  const { t } = useTranslation();
  const { term } = useStoryVocabulary();
  const { colors } = useTheme();
  const navigation =
    useNavigation<NativeStackNavigationProp<NarrativeElementsStackParamList, 'StoryTimeline'>>();
  const canvas = useRef<StoryTimelineCanvasHandle>(null);
  const zoomIn = useCallback(() => canvas.current?.zoomBy(1.25), []);
  const zoomOut = useCallback(() => canvas.current?.zoomBy(0.8), []);
  const fitCanvasToScreen = useCallback(() => canvas.current?.fitToScreen(), []);
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const timeline = useStoryTimeline();
  const {
    story,
    loading,
    saving,
    chapters,
    scenes,
    events,
    anchors,
    chapterIds,
    setChapterIds,
    scaleMode,
    setScaleMode,
    eventPlacement,
    setEventPlacement,
    showEvents,
    setShowEvents,
    showSceneNames,
    setShowSceneNames,
    layout,
    dateForRow,
    describeSceneDay,
    storyDurationLabel,
    exportTimeline,
  } = timeline;

  useScreenHeader({
    target: 'parent',
    title: t('story_timeline_title'),
  });
  useEffect(() => {
    canvas.current?.fitToScreen();
  }, [eventPlacement, scaleMode]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        root: { flex: 1, backgroundColor: colors.background },
        controls: { position: 'absolute', right: 14, bottom: 18, gap: 8 },
        control: {
          width: 42,
          height: 42,
          borderRadius: 21,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.border,
        },
        legend: {
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: 12,
          paddingHorizontal: 14,
          paddingTop: 8,
          paddingBottom: 6,
        },
        legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
        legendGap: { width: 18, borderTopWidth: 2, borderStyle: 'dashed' },
        legendDuration: { width: 18, height: 10, borderRadius: 3 },
        legendText: { fontSize: 11 },
        scaleModeControl: {
          flexDirection: 'row',
          alignSelf: 'flex-start',
          marginHorizontal: 14,
          marginBottom: 4,
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 8,
          overflow: 'hidden',
        },
        scaleModeButton: { paddingHorizontal: 10, paddingVertical: 8 },
        scaleModeText: { fontSize: 12, fontWeight: '700' },
        warning: {
          marginHorizontal: 14,
          marginBottom: 6,
          color: colors.error,
          fontSize: 12,
          lineHeight: 17,
        },
        message: { padding: 28, color: colors.textSecondary, textAlign: 'center' },
      }),
    [colors],
  );

  const chapterFilterOptions = useMemo(() => {
    const colorsByChapter = buildChapterColors(chapters);
    return chapters.map((chapter) => ({
      label: chapter.name,
      value: chapter.id,
      color: colorsByChapter.get(chapter.id),
    }));
  }, [chapters]);

  if (story?.type !== 'linear')
    return (
      <View style={styles.root}>
        <Text style={styles.message}>{t('story_timeline_branching_unavailable')}</Text>
      </View>
    );
  if (loading)
    return (
      <View style={[styles.root, { alignItems: 'center', justifyContent: 'center' }]}>
        <LoadingIndicator color={colors.primary} />
      </View>
    );

  return (
    <View style={styles.root}>
      <MultiSelectPill
        options={chapterFilterOptions}
        selectedValues={chapterIds}
        onSelectionChange={setChapterIds}
        placeholder={term('Chapter', true)}
        noOptionsText={t('no_chapters_available')}
        searchPlaceholder={t('search')}
        selectionSummary={
          chapterIds.length === chapters.length ? t('story_timeline_all_chapters') : undefined
        }
        triggerStyle={{ marginHorizontal: 8, marginTop: 10, minHeight: 42, paddingVertical: 5 }}
      />
      <View style={styles.legend}>
        <View style={styles.legendItem}>
          <View style={[styles.legendGap, { borderColor: colors.textSecondary }]} />
          <Text style={[styles.legendText, { color: colors.textSecondary }]}>
            {t('story_timeline_gap')}
          </Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.legendDuration, { backgroundColor: colors.primary }]} />
          <Text style={[styles.legendText, { color: colors.textSecondary }]}>
            {t('story_timeline_duration')}
          </Text>
        </View>
        <Text style={[styles.legendText, { color: colors.textSecondary }]}>
          {scaleMode === 'compact'
            ? `⋯ ${t('story_timeline_compressed')}`
            : t('story_timeline_proportional_legend')}
        </Text>
      </View>
      <View style={styles.scaleModeControl}>
        {(['compact', 'proportional'] as const).map((mode) => {
          const selected = scaleMode === mode;
          return (
            <TouchableOpacity
              key={mode}
              onPress={() => setScaleMode(mode)}
              style={[
                styles.scaleModeButton,
                selected && { backgroundColor: colors.primaryContainer },
              ]}
            >
              <Text
                style={[
                  styles.scaleModeText,
                  { color: selected ? colors.onPrimaryContainer : colors.textSecondary },
                ]}
              >
                {t(`story_timeline_scale_${mode}`)}
              </Text>
            </TouchableOpacity>
          );
        })}
        <TouchableOpacity
          onPress={() => setShowEvents((shown) => !shown)}
          style={[
            styles.scaleModeButton,
            { borderLeftWidth: 1, borderLeftColor: colors.border },
            showEvents && { backgroundColor: colors.primaryContainer },
          ]}
          accessibilityRole="switch"
          accessibilityState={{ checked: showEvents }}
        >
          <Text
            style={[
              styles.scaleModeText,
              { color: showEvents ? colors.onPrimaryContainer : colors.textSecondary },
            ]}
          >
            {t('story_timeline_show_events')}
          </Text>
        </TouchableOpacity>
        {showEvents && (
          <TouchableOpacity
            onPress={() =>
              setEventPlacement((current) => (current === 'overlay' ? 'inline' : 'overlay'))
            }
            style={[
              styles.scaleModeButton,
              { borderLeftWidth: 1, borderLeftColor: colors.border },
              eventPlacement === 'inline' && { backgroundColor: colors.primaryContainer },
            ]}
            accessibilityRole="switch"
            accessibilityState={{ checked: eventPlacement === 'inline' }}
          >
            <Text
              style={[
                styles.scaleModeText,
                {
                  color:
                    eventPlacement === 'inline' ? colors.onPrimaryContainer : colors.textSecondary,
                },
              ]}
            >
              {t('story_timeline_events_inline')}
            </Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          onPress={() => setShowSceneNames((shown) => !shown)}
          style={[
            styles.scaleModeButton,
            { borderLeftWidth: 1, borderLeftColor: colors.border },
            showSceneNames && { backgroundColor: colors.primaryContainer },
          ]}
          accessibilityRole="switch"
          accessibilityState={{ checked: showSceneNames }}
        >
          <Text
            style={[
              styles.scaleModeText,
              { color: showSceneNames ? colors.onPrimaryContainer : colors.textSecondary },
            ]}
          >
            {t('story_timeline_show_names')}
          </Text>
        </TouchableOpacity>
      </View>
      {showEvents && layout.unanchoredNames.length > 0 && (
        <Text style={[styles.warning, { color: colors.textSecondary }]}>
          {t('story_timeline_unanchored')}: {layout.unanchoredNames.join(', ')}
        </Text>
      )}
      {layout.hasProportionalScaleWarning && (
        <Text style={styles.warning}>{t('story_timeline_proportional_warning')}</Text>
      )}
      {layout.rows.length ? (
        <StoryTimelineCanvas
          ref={canvas}
          layout={layout}
          onPressScene={(id) => {
            setSelectedEventId(null);
            setSelectedSceneId(id);
          }}
          onPressEvent={(id) => {
            setSelectedSceneId(null);
            setSelectedEventId(id);
          }}
          showSceneNames={showSceneNames}
          dateForRow={dateForRow}
          storyDurationTitle={t('story_timeline_story_duration')}
          storyDurationLabel={storyDurationLabel}
        />
      ) : (
        <Text style={styles.message}>{t('story_timeline_no_scenes')}</Text>
      )}
      <View style={styles.controls}>
        <TouchableOpacity
          style={styles.control}
          onPress={zoomIn}
          disabled={saving}
          accessibilityLabel={t('zoom_in')}
        >
          <Ionicons name="add" size={20} color={colors.text} />
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.control}
          onPress={zoomOut}
          disabled={saving}
          accessibilityLabel={t('zoom_out')}
        >
          <Ionicons name="remove" size={20} color={colors.text} />
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.control}
          onPress={fitCanvasToScreen}
          disabled={saving}
          accessibilityLabel={t('fit_to_screen')}
        >
          <Ionicons name="scan-outline" size={20} color={colors.text} />
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.control}
          onPress={exportTimeline}
          disabled={saving}
          accessibilityLabel={t('story_timeline_export_image')}
        >
          <Ionicons name="image-outline" size={20} color={colors.text} />
        </TouchableOpacity>
      </View>
      <StoryTimelineSheets
        scenes={scenes}
        chapters={chapters}
        events={events}
        anchors={anchors}
        selectedSceneId={selectedSceneId}
        selectedEventId={selectedEventId}
        onSelectScene={setSelectedSceneId}
        onSelectEvent={setSelectedEventId}
        onOpenEvent={(eventId) => navigation.navigate('ChapterDetail', { chapterId: eventId })}
        describeSceneDay={describeSceneDay}
      />
    </View>
  );
};
export default StoryTimelineScreen;
