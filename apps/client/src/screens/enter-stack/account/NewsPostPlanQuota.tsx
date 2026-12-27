import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import type { ThemeColors } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { formatBytes } from '@/src/utils/format/formatBytes';
import type { NewsPostPlanLimits } from './newsPostPlanLimits';

/**
 * What the selected server's plan allows for this post: the daily publish count, the image
 * allowance and the post-storage total. Its own section, so learning the plan (or switching to a
 * server with another one) redraws only these lines - the form around them keeps its values.
 */
const NewsPostPlanQuota = ({
  limits,
  publishBlocked,
}: {
  limits: NewsPostPlanLimits;
  publishBlocked: boolean;
}) => {
  const { t } = useTranslation();
  const styles = useThemedStyles(createStyles);

  return (
    <View style={styles.section} testID="news-editor-plan-quota">
      <Text style={styles.line}>
        {`${t('news_quota_posts_per_day')}: ${
          limits.maxPostsPerDay === null
            ? t('news_quota_unlimited')
            : `${limits.postsPublishedToday}/${limits.maxPostsPerDay}`
        }`}
      </Text>
      {limits.maxImagesPerPost !== null ? (
        <Text style={styles.line}>
          {limits.maxImagesPerPost === 0
            ? t('news_editor_no_images_in_plan')
            : t('news_editor_images_limit', { count: limits.maxImagesPerPost })}
        </Text>
      ) : null}
      {limits.maxNewsStorageBytesTotal !== null ? (
        <Text style={styles.line}>
          {`${t('news_quota_storage')}: ${formatBytes(limits.newsStorageBytesUsed)} / ${formatBytes(limits.maxNewsStorageBytesTotal)}`}
        </Text>
      ) : null}
      {publishBlocked ? (
        <Text style={styles.warning} testID="news-editor-post-limit">
          {t('news_editor_posts_limit_reached', { limit: limits.maxPostsPerDay ?? 0 })}
        </Text>
      ) : null}
    </View>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    section: { marginTop: 12, gap: 2 },
    line: { fontSize: 13, color: colors.textSecondary },
    warning: { fontSize: 13, color: colors.error, marginTop: 4 },
  });

export default NewsPostPlanQuota;
