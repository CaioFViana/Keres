import type { OwnNewsPost } from '@keres/shared';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { LoadingIndicator } from '@/src/components/common/feedback/LoadingIndicator/LoadingIndicator';
import Button from '@/src/components/common/controls/Button/Button';
import {
  ScreenError,
  ScreenLoading,
} from '@/src/components/common/feedback/ScreenState/ScreenState';
import { AppAlert } from '@/src/state/ui/AppAlert';
import { useDrizzle } from '@/src/db';
import type { ServerSelect } from '@/src/db/schemas/servers';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import type { ServerManagementStackParamList } from '@/src/navigation/stacks/ServerManagementStack';
import { newsPostApiService } from '@/src/services/api/NewsPostApiService';
import { userApiService } from '@/src/services/api/UserApiService';
import { createServerService } from '@/src/services/servers/ServerService';
import { useTheme, type ThemeColors } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { commonScreenStyleDefs } from '@/src/theme/commonStyles';
import { formatBytes } from '@keres/shared';
import { isOfflineError } from '@/src/services/api/apiClient';
import { logger } from '@/src/utils/logging/logger';

type Route = RouteProp<ServerManagementStackParamList, 'MyNewsPosts'>;
type Navigation = NativeStackNavigationProp<ServerManagementStackParamList, 'MyNewsPosts'>;

const PAGE_SIZE = 20;

/**
 * The signed-in account's own posts on one server: drafts, published and hidden, newest first.
 * This is the management side of the Timeline - the public side is the author's page. Posts live
 * only on the server (no local table), so the list is asked again every time the screen focuses.
 */
const MyNewsPostsScreen = () => {
  const { t } = useTranslation();
  useBackButtonHandler({ showWebBackButton: true });
  const navigation = useNavigation<Navigation>();
  const route = useRoute<Route>();
  const { serverId } = route.params;
  const db = useDrizzle();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const [server, setServer] = useState<ServerSelect | null>(null);
  const [serverMissing, setServerMissing] = useState(false);
  const [posts, setPosts] = useState<OwnNewsPost[] | null>(null);
  const [total, setTotal] = useState(0);
  const [failed, setFailed] = useState(false);
  const [quotaLine, setQuotaLine] = useState<string | null>(null);

  useScreenHeader({
    target: 'parent',
    title: t('news_my_posts_title'),
    actions: [
      {
        id: 'news-new',
        icon: 'create-outline',
        label: t('news_new_post'),
        visible: !!server,
        onPress: () => {
          if (server) navigation.navigate('NewsPostEditor', { serverId: server.id });
        },
      },
    ],
  });

  const load = useCallback(
    async (offset: number, append: boolean) => {
      if (!server) return;
      try {
        const page = await newsPostApiService.listMine(server, { limit: PAGE_SIZE, offset });
        if (append) {
          setPosts((current) => {
            const seen = new Set((current ?? []).map((post) => post.id));
            return [...(current ?? []), ...page.items.filter((post) => !seen.has(post.id))];
          });
        } else {
          setPosts(page.items);
        }
        setTotal(page.total);
        setFailed(false);
      } catch (error) {
        logger.error('MyNewsPostsScreen: failed to load the posts.', error);
        setFailed(true);
        if (isOfflineError(error)) {
          AppAlert.alert(t('news_my_posts_title'), t('news_offline'));
        }
      }
    },
    [server, t],
  );

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      void (async () => {
        const fetched = await createServerService(db).getServerById(serverId);
        if (!alive) return;
        if (!fetched) {
          setServerMissing(true);
          return;
        }
        setServer(fetched);
        const page = await newsPostApiService
          .listMine(fetched, { limit: PAGE_SIZE, offset: 0 })
          .catch(() => null);
        if (!alive) return;
        if (page) {
          setPosts(page.items);
          setTotal(page.total);
        } else {
          setFailed(true);
        }
        const plan = await userApiService.getOwnPlan(fetched).catch(() => null);
        if (alive && plan) {
          const perDay =
            plan.maxNewsPostsPerDay === null
              ? t('news_quota_unlimited')
              : `${plan.newsPostsPublishedToday}/${plan.maxNewsPostsPerDay}`;
          const storage =
            plan.maxNewsStorageBytesTotal === null
              ? t('news_quota_unlimited')
              : `${formatBytes(plan.newsStorageBytesUsed)} / ${formatBytes(plan.maxNewsStorageBytesTotal)}`;
          setQuotaLine(
            `${t('news_quota_posts_per_day')}: ${perDay} · ${t('news_quota_storage')}: ${storage}`,
          );
        }
      })();
      return () => {
        alive = false;
      };
    }, [db, serverId, t]),
  );

  if (serverMissing) {
    return <ScreenError message={t('server_not_found')} onGoBack={() => navigation.goBack()} />;
  }
  if (!server) {
    return <ScreenLoading message={t('loading')} />;
  }

  const statusLabel = (post: OwnNewsPost): string =>
    post.isDeleted
      ? t('news_status_hidden')
      : post.status === 'draft'
        ? t('news_status_draft')
        : t('news_status_published');

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.intro}>{t('news_my_posts_intro')}</Text>
      {quotaLine ? <Text style={styles.quota}>{quotaLine}</Text> : null}

      {failed && posts === null ? (
        <View style={styles.state}>
          <Text style={styles.stateText}>{t('news_list_failed')}</Text>
          <Button
            variant="secondary"
            icon="refresh-outline"
            onPress={() => void load(0, false)}
            testID="news-my-retry"
          >
            {t('showcase_retry')}
          </Button>
        </View>
      ) : posts === null ? (
        <LoadingIndicator style={styles.state} testID="news-my-loading" />
      ) : posts.length === 0 ? (
        <View style={styles.state}>
          <Text style={styles.stateText}>{t('news_my_posts_empty')}</Text>
          <Button
            icon="create-outline"
            onPress={() => navigation.navigate('NewsPostEditor', { serverId: server.id })}
            testID="news-my-new"
          >
            {t('news_new_post')}
          </Button>
        </View>
      ) : (
        <>
          {posts.map((post) => (
            <Pressable
              key={post.id}
              accessibilityRole="button"
              accessibilityLabel={post.title}
              testID={`news-my-post-${post.id}`}
              onPress={() =>
                navigation.navigate('NewsPostEditor', { serverId: server.id, postId: post.id })
              }
              style={({ pressed }) => [styles.card, pressed && styles.pressed]}
            >
              <View style={styles.cardTexts}>
                <Text style={styles.cardTitle} numberOfLines={2}>
                  {post.title}
                </Text>
                <Text style={styles.cardDetail} numberOfLines={2}>
                  {post.body}
                </Text>
                <Text style={styles.cardDetail}>
                  {`${statusLabel(post)}${post.isEdited ? ` · ${t('news_edited')}` : ''} · ${t('news_images_count', { count: post.attachments.length })}`}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
            </Pressable>
          ))}
          {posts.length < total ? (
            <Button
              variant="secondary"
              onPress={() => void load(posts.length, true)}
              testID="news-my-more"
            >
              {t('news_show_more')}
            </Button>
          ) : null}
        </>
      )}
    </ScrollView>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    ...commonScreenStyleDefs(colors),
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 20, paddingBottom: 60 },
    intro: { fontSize: 15, lineHeight: 21, color: colors.textSecondary, marginBottom: 8 },
    quota: { fontSize: 13, color: colors.textSecondary, marginBottom: 16 },
    state: { marginTop: 40, alignItems: 'center', gap: 12 },
    stateText: { fontSize: 15, color: colors.textSecondary, textAlign: 'center' },
    card: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      borderRadius: 10,
      padding: 12,
      marginBottom: 8,
    },
    pressed: { opacity: 0.7 },
    cardTexts: { flex: 1, minWidth: 0, gap: 2 },
    cardTitle: { fontSize: 16, fontWeight: '600', color: colors.text },
    cardDetail: { fontSize: 13, color: colors.textSecondary },
  });

export default MyNewsPostsScreen;
