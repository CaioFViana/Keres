import type { AccountPlan } from '@keres/shared';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import CollapsibleCard from '@/src/components/common/display/CollapsibleCard/CollapsibleCard';
import type { ThemeColors } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { planLimitRows, type PlanLimitRow } from '@/src/utils/billing/planLimitLines';
import { formatBytes } from '@/src/utils/format/formatBytes';
import { serverCardStyleDefs } from './serverCardStyleDefs';

export interface PlanLimitsCardProps {
  plan: AccountPlan;
}

/**
 * What the plan a person has comes with: a collapsible card named by its tier, with every aspect
 * of the plan on its own label-and-value line like the server's own details — its ceilings
 * (news posting included) and how much of the capped ones they use. Shown for any plan - the
 * free one every account starts on included - so the person need not open a story, or look
 * elsewhere, to learn what they have.
 */
const PlanLimitsCard: React.FC<PlanLimitsCardProps> = ({ plan }) => {
  const { t } = useTranslation();
  const styles = useThemedStyles(createStyles);

  const usageRows: PlanLimitRow[] = [];
  if (plan.maxStories !== null) {
    usageRows.push({
      label: t('plan_row_stories_used'),
      value: t('plan_card_story_items_of', { used: plan.storiesUsed, limit: plan.maxStories }),
    });
  }
  if (plan.maxEntitiesTotal !== null) {
    usageRows.push({
      label: t('plan_row_entities_used'),
      value: t('plan_card_story_items_of', {
        used: plan.entitiesUsedTotal,
        limit: plan.maxEntitiesTotal,
      }),
    });
  }
  if (plan.maxNewsPostsPerDay !== null && plan.maxNewsPostsPerDay !== undefined) {
    usageRows.push({
      label: t('news_quota_posts_per_day'),
      value: t('plan_card_story_items_of', {
        used: plan.newsPostsPublishedToday,
        limit: plan.maxNewsPostsPerDay,
      }),
    });
  }
  if (plan.maxNewsStorageBytesTotal !== null && plan.maxNewsStorageBytesTotal !== undefined) {
    usageRows.push({
      label: t('news_quota_storage'),
      value: t('plan_card_story_items_of', {
        used: formatBytes(plan.newsStorageBytesUsed),
        limit: formatBytes(plan.maxNewsStorageBytesTotal),
      }),
    });
  }
  const rows = [...planLimitRows(plan, t), ...usageRows];

  return (
    <View testID="plan-limits-card">
      <CollapsibleCard title={plan.tierName ?? t('plan_card_no_plan')}>
        {plan.isDefault ? <Text style={styles.hint}>{t('plan_card_default_hint')}</Text> : null}
        {rows.map((row, index) => (
          <View key={row.label} style={[styles.row, index === rows.length - 1 && styles.lastRow]}>
            <Text style={styles.label}>{row.label}</Text>
            <Text style={styles.value} selectable>
              {row.value}
            </Text>
          </View>
        ))}
      </CollapsibleCard>
    </View>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    ...serverCardStyleDefs(colors),
    hint: { fontSize: 13, color: colors.textSecondary, paddingBottom: 8 },
  });

export default PlanLimitsCard;
