import Button from '@/src/components/common/controls/Button/Button';
import {
  ScreenError,
  ScreenLoading,
} from '@/src/components/common/feedback/ScreenState/ScreenState';
import StepPager, { useStepPager } from '@/src/components/layout/StepPager/StepPager';
import StepProgress from '@/src/components/layout/StepProgress/StepProgress';
import ScreenSection from '@/src/components/layout/ScreenSection/ScreenSection';
import { useNavigateAcrossStacks } from '@/src/hooks/nav/useNavigateAcrossStacks';
import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useStoryStore } from '@/src/state/story/storyStore';
import { type ThemeColors, useTheme } from '@/src/theme';
import { commonScreenStyleDefs } from '@/src/theme/commonStyles';
import { typography } from '@/src/theme/tokens';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { PublishAudienceStep } from './PublishAudienceStep';
import { PublishManuscriptSection } from './PublishManuscriptSection';
import { PublishPublishedStep } from './PublishPublishedStep';
import { PublishReviewStep } from './PublishReviewStep';
import { buildStoryPublicUrl } from '@/src/utils/format/showcaseUrls';
import { useStoryPublishing } from './useStoryPublishing';

/** What goes out, then name and access, then review and publish - one decision per step. */
const REVIEW_STEP = 2;

/**
 * Publishing the open story to its server's public page, as three questions in order - what goes
 * out, how the version is named and who may open it, and a review of both before anything is sent -
 * with a fourth step, once something is out, holding the public link and the versions. The decisions
 * the screen cannot make for the person - a story that never left the device, or that is somebody
 * else's - are said in place of the steps, not hidden.
 */
const StoryPublishScreen = () => {
  const { t } = useTranslation();
  useScreenHeader({ target: 'parent', title: t('publish_story_title') });
  const { colors } = useTheme();
  // Opened from the dashboard's card as well as from the hub: the header's back takes the way back registered
  // for it (the dashboard) or, from the hub, goes back one screen.
  useBackButtonHandler({ showWebBackButton: true });
  const navigateAcross = useNavigateAcrossStacks();
  const storyId = useStoryStore((state) => state.selectedStory?.id);
  const publishing = useStoryPublishing(storyId);
  const { load } = publishing;
  const styles = useThemedStyles(createStyles);

  const [pageState, setPageState] = useState(0);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const published = publishing.showcase?.isPublished ?? false;
  const stepCount = published ? REVIEW_STEP + 2 : REVIEW_STEP + 1;
  // Unpublishing removes the last step under the reader: the page on screen is clamped to the
  // steps that exist, and the pager follows it there.
  const page = Math.min(pageState, stepCount - 1);
  const goTo = useCallback((next: number) => setPageState(next), []);

  const nothingSelected = publishing.manuscript.nothingSelected;
  // Forward is earned by choosing something to send; busy holds the reader on the review. Backward
  // is always open - going back to change an answer is the point of the steps.
  const handlePageChange = useCallback(
    (next: number) => {
      if (next === page) return true;
      if (publishing.busy) return false;
      if (next > page && next > 0 && nothingSelected) return false;
      goTo(next);
      return true;
    },
    [page, publishing.busy, nothingSelected, goTo],
  );
  const [scrollX, scrollRef, onScroll] = useStepPager({
    page,
    pageWidth: size.width,
    onPageChange: handlePageChange,
  });

  if (publishing.loading) return <ScreenLoading />;
  if (publishing.error) return <ScreenError message={publishing.error} padded />;

  if (publishing.blocker || !publishing.story || !publishing.server || !publishing.showcase) {
    const noServer = publishing.blocker !== 'not-owner';
    return (
      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        <View style={styles.card}>
          <View style={styles.statusRow}>
            <Ionicons
              name={noServer ? 'cloud-offline-outline' : 'lock-closed-outline'}
              size={28}
              color={colors.textSecondary}
            />
            <View style={styles.statusBody}>
              <Text style={styles.statusTitle}>
                {t(noServer ? 'story_publish_no_server_title' : 'story_publish_not_owner_title')}
              </Text>
              <Text style={styles.statusMeta}>
                {t(noServer ? 'story_publish_no_server_body' : 'story_publish_not_owner_body')}
              </Text>
            </View>
          </View>
          {noServer ? (
            <TouchableOpacity
              style={styles.outlineButton}
              testID="story-publish-open-collaboration"
              onPress={() => navigateAcross('StorySettings', 'StorySettingsCollaboration', {})}
            >
              <Text style={styles.outlineButtonText}>{t('story_publish_send_to_server')}</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </ScrollView>
    );
  }

  const { story, server, manuscript, busy } = publishing;
  const url = buildStoryPublicUrl(server.url, story.id);

  // No pointerEvents trap on the pages beside this one: the horizontal pager already leaves them
  // off screen and out of reach, and the steps behind are pressed the same way in tests.
  const renderPage = (testID: string, children: React.ReactNode) => (
    <View style={[styles.page, { width: size.width, height: size.height }]} testID={testID}>
      <ScrollView
        style={styles.pageScroll}
        contentContainerStyle={styles.pageContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator
      >
        {children}
      </ScrollView>
    </View>
  );

  return (
    <View style={styles.root}>
      <View
        style={styles.pagerWrap}
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          setSize((previous) =>
            previous.width === width && previous.height === height ? previous : { width, height },
          );
        }}
      >
        <StepPager
          scrollRef={scrollRef}
          onScroll={onScroll}
          pageWidth={size.width}
          height={size.height}
        >
          {renderPage(
            'story-publish-step-what',
            <>
              <Text style={styles.description}>{t('publish_story_description')}</Text>
              <ScreenSection title={t('story_publish_step_what')} />
              <PublishManuscriptSection story={story} manuscript={manuscript} disabled={busy} />
            </>,
          )}
          {renderPage(
            'story-publish-step-who',
            <>
              <ScreenSection title={t('story_publish_step_who')} />
              <PublishAudienceStep publishing={publishing} />
            </>,
          )}
          {renderPage(
            'story-publish-step-review',
            <>
              <ScreenSection title={t('story_publish_step_review')} />
              <PublishReviewStep publishing={publishing} />
            </>,
          )}
          {published &&
            renderPage(
              'story-publish-step-published',
              <PublishPublishedStep publishing={publishing} url={url} />,
            )}
        </StepPager>
      </View>

      <View style={styles.footer}>
        <View style={styles.footerSide}>
          {page > 0 ? (
            <TouchableOpacity
              testID="story-publish-back"
              accessibilityRole="button"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={() => {
                if (!busy) goTo(page - 1);
              }}
            >
              <Text style={styles.backText}>{t('welcome_back')}</Text>
            </TouchableOpacity>
          ) : null}
        </View>
        <StepProgress
          current={page}
          total={stepCount}
          scrollX={scrollX}
          pageWidth={size.width}
          onSelect={handlePageChange}
        />
        <View style={styles.footerEnd}>
          {page < REVIEW_STEP ? (
            <Button
              testID="story-publish-next"
              disabled={busy || (page === 0 && nothingSelected)}
              style={styles.primaryAction}
              onPress={() => {
                if (!busy && !(page === 0 && nothingSelected)) goTo(page + 1);
              }}
            >
              {t('next')}
            </Button>
          ) : null}
        </View>
      </View>
    </View>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    ...commonScreenStyleDefs(colors),
    root: { flex: 1 },
    pagerWrap: { flex: 1 },
    page: { flexGrow: 0 },
    pageScroll: { flex: 1 },
    pageContent: { padding: 20, paddingBottom: 40 },
    description: { ...typography.body, color: colors.textSecondary, marginBottom: 16 },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: 10,
      borderWidth: StyleSheet.hairlineWidth,
      marginBottom: 20,
      padding: 14,
    },
    content: { padding: 20, paddingBottom: 60 },
    statusRow: { alignItems: 'center', flexDirection: 'row', gap: 12 },
    statusBody: { flex: 1 },
    statusTitle: { ...typography.sectionTitle, color: colors.text },
    statusMeta: { color: colors.textSecondary, fontSize: 12, lineHeight: 17, marginTop: 2 },
    outlineButton: {
      alignItems: 'center',
      alignSelf: 'flex-start',
      borderColor: colors.primary,
      borderRadius: 8,
      borderWidth: 1,
      marginTop: 12,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    outlineButtonText: { ...typography.label, color: colors.primary },
    footer: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 20,
      paddingVertical: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
      backgroundColor: colors.background,
    },
    footerSide: { flex: 1 },
    footerEnd: { flex: 1, alignItems: 'flex-end' },
    // The forward action is the filled system button, as on the first-run welcome; going back
    // stays the plain text both footers use there.
    primaryAction: { minWidth: 160, paddingVertical: 14, borderRadius: 14 },
    backText: { color: colors.primary, fontSize: 16, fontWeight: '600', padding: 10 },
  });

export default StoryPublishScreen;
