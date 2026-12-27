import { Ionicons } from '@expo/vector-icons';
import type { Effect } from '@keres/shared/entities/narrative/Effect';
import type { GraphNode, StoryGraphLayout } from '@keres/shared/graphs/story/storyGraphLayout';
import type { ThemeColors } from '@keres/shared/theme/ThemeColors';
import type { TFunction } from 'i18next';
import { useMemo, type RefObject } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { commonDetailStyleDefs, commonScreenStyleDefs } from '@/src/theme/commonStyles';
import {
  ScreenError,
  ScreenLoading,
} from '@/src/components/common/feedback/ScreenState/ScreenState';
import GraphEmptyState from '@/src/components/features/graphs/GraphEmptyState/GraphEmptyState';
import GraphCanvasControls from '@/src/components/features/graphs/GraphCanvasControls/GraphCanvasControls';
import { graphMapHeaderStyleDefs } from '@/src/components/features/graphs/graphMapHeaderStyles';
import GraphNodeSheet from '@/src/components/features/graphs/GraphNodeSheet/GraphNodeSheet';
import MultiSelectPill from '@/src/components/common/inputs/MultiSelectPill/MultiSelectPill';
import StoryGraphCanvas, {
  type StoryGraphCanvasHandle,
} from '@/src/components/features/graphs/StoryGraph/StoryGraphCanvas';
import { describeEffect } from '@/src/utils/analysis/choiceCheckEffectDescriptions';
import {
  formatSceneGap,
  formatSceneUniverseDuration,
  hasSceneGap,
  hasSceneUniverseDuration,
} from '@/src/utils/scene/sceneTiming';

/**
 * Presentation contract for the choice graph screen.
 * Callbacks use method syntax so existing screen handlers remain assignable (bivariant).
 */
/** One choice leaving or entering the selected scene, as the story map lists it. */
export interface SceneNodeConnection {
  choiceId: string;
  text: string;
  sceneId: string;
  sceneName: string;
  /** A compact summary of the Choice's checks/effects - undefined when it has none. */
  extra?: string;
}

export interface ChoiceViewContentProps {
  t: TFunction;
  colors: ThemeColors;
  calendar: unknown;
  navigation: { goBack(): void };
  canvasRef: RefObject<StoryGraphCanvasHandle | null>;
  selectedStory:
    | {
        id?: string;
        name?: string | null;
        title?: string | null;
        normalizeSceneTiming?: boolean;
      }
    | null
    | undefined;
  plots: { id: string; name: string }[];
  selectedPlotIds: string[];
  setSelectedPlotIds(ids: string[]): void;
  layout: StoryGraphLayout;
  showEdgeLabels: boolean;
  highlightedNodeIds?: ReadonlySet<string>;
  selectedNodeId: string | null;
  setSelectedNodeId(id: string | null): void;
  handleSelectNode(node: GraphNode): void;
  setLabelsOverride(value: boolean): void;
  exporting: boolean;
  handleExport(): void | Promise<void>;
  selectedNode: GraphNode | null;
  selectedSceneEffects: Effect[];
  itemNamesById: Record<string, string>;
  connections: { outgoing: SceneNodeConnection[]; incoming: SceneNodeConnection[] };
  handleOpenScene(sceneId: string): void;
  mapSubtitle: string;
  loading: boolean;
  error: string | null | undefined;
}

export function ChoiceViewContent(props: ChoiceViewContentProps) {
  const {
    t,
    colors,
    calendar,
    navigation,
    canvasRef,
    selectedStory,
    plots,
    selectedPlotIds,
    setSelectedPlotIds,
    layout,
    showEdgeLabels,
    highlightedNodeIds,
    selectedNodeId,
    setSelectedNodeId,
    handleSelectNode,
    setLabelsOverride,
    exporting,
    handleExport,
    selectedNode,
    selectedSceneEffects,
    itemNamesById,
    connections,
    handleOpenScene,
    mapSubtitle,
    loading,
    error,
  } = props;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        ...commonScreenStyleDefs(colors),
        ...commonDetailStyleDefs(colors),
        ...graphMapHeaderStyleDefs(colors),
        header: {
          backgroundColor: colors.surface,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
          paddingTop: 10,
          paddingBottom: 3,
        },
        legendBar: {
          // Without this the horizontal ScrollView stretches vertically and eats half the screen: inside a column
          // container it grows along the cross axis by default.
          flexGrow: 0,
          flexShrink: 0,
        },
        legendContent: {
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 12,
          paddingVertical: 8,
        },
        legendChip: {
          flexDirection: 'row',
          alignItems: 'center',
          marginRight: 14,
        },
        legendSwatch: {
          width: 11,
          height: 11,
          borderRadius: 3,
          marginRight: 5,
        },
        legendOutline: {
          width: 11,
          height: 11,
          borderRadius: 3,
          borderWidth: 2,
          marginRight: 5,
        },
        legendDash: {
          width: 14,
          height: 0,
          borderTopWidth: 2,
          borderStyle: 'dashed',
          marginRight: 5,
        },
        legendLabel: {
          fontSize: 11,
          color: colors.textSecondary,
        },
        warningBar: {
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 12,
          paddingVertical: 8,
          backgroundColor: colors.surface,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
        },
        warningText: {
          flex: 1,
          marginLeft: 8,
          fontSize: 12,
          color: colors.textSecondary,
        },
      }),
    [colors],
  );

  if (loading) {
    return <ScreenLoading message={t('loading_graph_data')} />;
  }

  if (error) {
    return <ScreenError message={error} onGoBack={() => navigation.goBack()} />;
  }

  if (layout.nodes.length === 0) {
    return (
      <GraphEmptyState colors={colors} icon="git-network-outline" message={t('story_map_empty')} />
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        {!!selectedStory?.title && (
          <Text style={styles.headerTitle} numberOfLines={1}>
            {selectedStory.title}
          </Text>
        )}
        <Text style={styles.headerSubtitle} numberOfLines={1}>
          {mapSubtitle}
        </Text>
        {plots.length ? (
          <View style={{ paddingHorizontal: 12, paddingTop: 8, zIndex: 5 }}>
            <MultiSelectPill
              options={plots.map((plot) => ({
                value: plot.id,
                label: plot.name,
              }))}
              selectedValues={selectedPlotIds}
              onSelectionChange={setSelectedPlotIds}
              placeholder={t('story_map_filter_plots')}
              noOptionsText={t('no_plots')}
            />
          </View>
        ) : null}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.legendBar}
          contentContainerStyle={styles.legendContent}
        >
          {layout.chapters.map((chapter) => (
            <View key={chapter.id} style={styles.legendChip}>
              <View style={[styles.legendSwatch, { backgroundColor: chapter.color }]} />
              <Text style={styles.legendLabel}>{`${chapter.name} (${chapter.sceneCount})`}</Text>
            </View>
          ))}
          <View style={styles.legendChip}>
            <View style={[styles.legendOutline, { borderColor: colors.accent }]} />
            <Text style={styles.legendLabel}>{t('story_map_badge_start')}</Text>
          </View>
          <View style={styles.legendChip}>
            <View style={[styles.legendOutline, { borderColor: colors.error }]} />
            <Text style={styles.legendLabel}>{t('story_map_badge_finish')}</Text>
          </View>
          {layout.hasBackwardEdges && (
            <View style={styles.legendChip}>
              <View style={[styles.legendDash, { borderTopColor: colors.textSecondary }]} />
              <Text style={styles.legendLabel}>{t('story_map_legend_loops')}</Text>
            </View>
          )}
        </ScrollView>
      </View>

      {layout.danglingChoiceCount > 0 && (
        <View style={styles.warningBar}>
          <Ionicons name="alert-circle-outline" size={16} color={colors.error} />
          <Text style={styles.warningText}>
            {t('story_map_dangling_choices', {
              count: layout.danglingChoiceCount,
            })}
          </Text>
        </View>
      )}

      <StoryGraphCanvas
        ref={canvasRef}
        layout={layout}
        showEdgeLabels={showEdgeLabels}
        selectedNodeId={selectedNodeId}
        highlightedNodeIds={highlightedNodeIds}
        onSelectNode={handleSelectNode}
      />

      <GraphCanvasControls
        variant="map"
        labels={{
          zoomIn: t('story_map_zoom_in'),
          zoomOut: t('story_map_zoom_out'),
          fit: t('story_map_fit'),
        }}
        exportLabel={t('story_map_export')}
        onZoomIn={() => canvasRef.current?.zoomBy(1.25)}
        onZoomOut={() => canvasRef.current?.zoomBy(0.8)}
        onFit={() => canvasRef.current?.fitToScreen()}
        edgeLabels={{
          visible: showEdgeLabels,
          label: t('story_map_toggle_labels'),
          onToggle: () => setLabelsOverride(!showEdgeLabels),
        }}
        exporting={exporting}
        onExport={handleExport}
      />

      {selectedNode && (
        <GraphNodeSheet
          title={selectedNode.scene.name}
          subtitle={
            selectedNode.chapterName
              ? {
                  text: selectedNode.chapterName,
                  color: selectedNode.chapterColor,
                }
              : undefined
          }
          badges={[
            ...(selectedNode.isStart
              ? [{ label: t('story_map_badge_start'), color: colors.accent }]
              : []),
            ...(selectedNode.isFinish
              ? [{ label: t('story_map_badge_finish'), color: colors.error }]
              : []),
            ...(selectedNode.isDetached
              ? [
                  {
                    label: t('story_map_badge_detached'),
                    color: colors.textSecondary,
                  },
                ]
              : []),
          ]}
          sections={[
            ...(selectedNode.scene.summary
              ? [
                  {
                    title: t('summary'),
                    description: selectedNode.scene.summary,
                  },
                ]
              : []),
            ...(hasSceneGap(selectedNode.scene) || hasSceneUniverseDuration(selectedNode.scene)
              ? [
                  {
                    title: t('scene_timing'),
                    description: [
                      hasSceneGap(selectedNode.scene)
                        ? `${t('gap')}: ${formatSceneGap(selectedNode.scene, t, {
                            normalize: selectedStory?.normalizeSceneTiming,
                            calendar: calendar as never,
                          })}`
                        : null,
                      hasSceneUniverseDuration(selectedNode.scene)
                        ? `${t('in_universe_duration')}: ${formatSceneUniverseDuration(
                            selectedNode.scene,
                            t,
                            {
                              normalize: selectedStory?.normalizeSceneTiming,
                              calendar: calendar as never,
                            },
                          )}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join('\n'),
                  },
                ]
              : []),
            ...(selectedSceneEffects.length > 0
              ? [
                  {
                    title: t('effects_title'),
                    description: selectedSceneEffects
                      .map((effect) => `• ${describeEffect(effect, itemNamesById, t)}`)
                      .join('\n'),
                  },
                ]
              : []),
            {
              title: t('story_map_outgoing_choices'),
              emptyMessage: t('story_map_no_outgoing_choices'),
              items: connections.outgoing.map((connection) => ({
                id: connection.choiceId,
                icon: 'arrow-forward' as const,
                label: connection.text || t('story_map_implicit_choice'),
                detail: connection.sceneName,
                extra: connection.extra,
                italicLabel: !connection.text,
                onPress: () => setSelectedNodeId(connection.sceneId),
              })),
            },
            {
              title: t('story_map_incoming_choices'),
              emptyMessage: t('story_map_no_incoming_choices'),
              items: connections.incoming.map((connection) => ({
                id: connection.choiceId,
                icon: 'arrow-back' as const,
                label: connection.text || t('story_map_implicit_choice'),
                detail: connection.sceneName,
                extra: connection.extra,
                italicLabel: !connection.text,
                onPress: () => setSelectedNodeId(connection.sceneId),
              })),
            },
          ]}
          actionLabel={t('story_map_open_scene')}
          onAction={() => handleOpenScene(selectedNode.id)}
          onClose={() => setSelectedNodeId(null)}
        />
      )}
    </View>
  );
}
