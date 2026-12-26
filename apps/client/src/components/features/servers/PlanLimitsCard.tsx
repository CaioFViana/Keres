import type { AccountPlan } from '@keres/shared';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import CollapsibleCard from '@/src/components/common/display/CollapsibleCard/CollapsibleCard';
import { type ThemeColors, useTheme } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { planLimitRows } from '@/src/utils/billing/planLimitLines';
import { planUsageLevel } from '@/src/utils/billing/planUsage';
import { formatBytes } from '@/src/utils/format/formatBytes';
import { serverCardStyleDefs } from './serverCardStyleDefs';

export interface PlanLimitsCardProps {
  plan: AccountPlan;
}

/** One capped ceiling and how much of it is in use, drawn as its line plus a usage bar. */
interface UsageRow {
  key: 'stories' | 'entities' | 'news-posts' | 'news-storage';
  label: string;
  valueText: string;
  used: number;
  limit: number;
}

/**
 * What the plan a person has comes with: a collapsible card named by its tier (closed until
 * tapped, with a DEFAULT pill when it is the plan every new account starts on), every ceiling
 * on its own label-and-value line like the server's own details — news posting included — and
 * each capped one with its use drawn as a bar. Shown for any plan, the free one included, so
 * the person need not open a story, or look elsewhere, to learn what they have.
 */
const PlanLimitsCard: React.FC<PlanLimitsCardProps> = ({ plan }) => {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const usageRows: UsageRow[] = [];
  if (plan.maxStories !== null) {
    usageRows.push({
      key: 'stories',
      label: t('plan_row_stories_used'),
      valueText: t('plan_card_story_items_of', { used: plan.storiesUsed, limit: plan.maxStories }),
      used: plan.storiesUsed,
      limit: plan.maxStories,
    });
  }
  if (plan.maxEntitiesTotal !== null) {
    usageRows.push({
      key: 'entities',
      label: t('plan_row_entities_used'),
      valueText: t('plan_card_story_items_of', {
        used: plan.entitiesUsedTotal,
        limit: plan.maxEntitiesTotal,
      }),
      used: plan.entitiesUsedTotal,
      limit: plan.maxEntitiesTotal,
    });
  }
  if (plan.maxNewsPostsPerDay !== null && plan.maxNewsPostsPerDay !== undefined) {
    usageRows.push({
      key: 'news-posts',
      label: t('news_quota_posts_per_day'),
      valueText: t('plan_card_story_items_of', {
        used: plan.newsPostsPublishedToday,
        limit: plan.maxNewsPostsPerDay,
      }),
      used: plan.newsPostsPublishedToday,
      limit: plan.maxNewsPostsPerDay,
    });
  }
  if (plan.maxNewsStorageBytesTotal !== null && plan.maxNewsStorageBytesTotal !== undefined) {
    usageRows.push({
      key: 'news-storage',
      label: t('news_quota_storage'),
      valueText: t('plan_card_story_items_of', {
        used: formatBytes(plan.newsStorageBytesUsed),
        limit: formatBytes(plan.maxNewsStorageBytesTotal),
      }),
      used: plan.newsStorageBytesUsed,
      limit: plan.maxNewsStorageBytesTotal,
    });
  }
  const ceilingRows = planLimitRows(plan, t);
  const totalRows = ceilingRows.length + usageRows.length;

  const barColor = (used: number, limit: number) => {
    const level = planUsageLevel(used, limit);
    return level === 'alert' ? colors.error : level === 'warning' ? colors.accent : colors.primary;
  };

  return (
    <View testID="plan-limits-card">
      <CollapsibleCard
        title={plan.tierName ?? t('plan_card_no_plan')}
        badge={plan.isDefault ? t('plan_default_badge') : undefined}
        initialExpanded={false}
      >
        {ceilingRows.map((row, index) => {
          // The separator stays under the last ceiling while usage blocks follow it.
          const isLast = usageRows.length === 0 && index === ceilingRows.length - 1;
          return (
            <View key={row.label} style={[styles.row, isLast && styles.lastRow]}>
              <Text style={styles.label}>{row.label}</Text>
              <Text style={styles.value} selectable>
                {row.value}
              </Text>
            </View>
          );
        })}
        {usageRows.map((row, index) => {
          const isLast = ceilingRows.length + index === totalRows - 1;
          const ratio = row.limit > 0 ? Math.min(1, Math.max(0, row.used / row.limit)) : 0;
          return (
            <View
              key={row.key}
              style={[styles.usageBlock, isLast && styles.lastRow]}
              testID={`plan-usage-${row.key}`}
            >
              <View style={[styles.row, styles.rowInner]}>
                <Text style={styles.label}>{row.label}</Text>
                <Text style={styles.value} selectable>
                  {row.valueText}
                </Text>
              </View>
              <View style={styles.barTrack} testID={`plan-usage-bar-track-${row.key}`}>
                <View
                  style={[
                    styles.barFill,
                    { width: `${ratio * 100}%`, backgroundColor: barColor(row.used, row.limit) },
                  ]}
                  testID={`plan-usage-bar-${row.key}`}
                />
              </View>
            </View>
          );
        })}
      </CollapsibleCard>
    </View>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    ...serverCardStyleDefs(colors),
    usageBlock: {
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    rowInner: { borderBottomWidth: 0, paddingVertical: 0 },
  });

export default PlanLimitsCard;
