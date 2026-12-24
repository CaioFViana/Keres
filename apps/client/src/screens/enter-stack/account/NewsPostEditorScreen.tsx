import type { NewsPostAttachmentInput, OwnNewsPost } from '@keres/shared';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { and, eq, inArray } from 'drizzle-orm';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Button from '@/src/components/common/controls/Button/Button';
import TextInput from '@/src/components/common/inputs/TextInput/TextInput';
import { AppAlert } from '@/src/state/ui/AppAlert';
import {
  ScreenError,
  ScreenLoading,
} from '@/src/components/common/feedback/ScreenState/ScreenState';
import { useDrizzle } from '@/src/db';
import { stories, type StorySelect } from '@/src/db/schemas/stories';
import type { ServerSelect } from '@/src/db/schemas/servers';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import type { ServerManagementStackParamList } from '@/src/navigation/stacks/ServerManagementStack';
import { newsPostApiService, type StagedNewsImage } from '@/src/services/api/NewsPostApiService';
import { UnsupportedMediaError, mediaFileService } from '@/src/services/media/MediaFileService';
import { createServerService } from '@/src/services/servers/ServerService';
import { useUserSettingsStore } from '@/src/state/app/userSettingsStore';
import { useTheme, type ThemeColors } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { commonScreenStyleDefs } from '@/src/theme/commonStyles';
import { filterStoriesByQuery, storyOwnerName } from './storyChoiceLabel';
import NewsPostImagesSection, { type ExistingAttachment } from './NewsPostImagesSection';
import NewsPostPlanQuota from './NewsPostPlanQuota';
import NewsPostStoryPicker from './NewsPostStoryPicker';
import { newsPostPlanLimits } from './newsPostPlanLimits';
import { useNewsPostPlan } from './useNewsPostPlan';
import { getServerAccessToken, isOfflineError } from '@/src/services/api/apiClient';
import { entityEventEmitter } from '@/src/state/events/EventEmitter';
import { NEWS_CHANGED } from '@/src/state/events/entityEvents';
import { serverDisplayName } from '@/src/utils/auth/defaultServer';
import { logger } from '@/src/utils/logging/logger';

type Route = RouteProp<ServerManagementStackParamList, 'NewsPostEditor'>;
type Navigation = NativeStackNavigationProp<ServerManagementStackParamList, 'NewsPostEditor'>;

/** The staging folder picked images wait in before their upload; not a story, never synced. */
const STAGING_ID = 'news-posts';

/**
 * Writing a Timeline post: which signed-in server it goes to, the text, the story it marks when
 * there is one, its images, and whether it is drafted or published. Opened from My posts (one
 * server, already chosen) and from the Timeline `+` (picked here). Draft-first, then the missing
 * image bytes, then publishing. The selected server's plan is asked first and shapes the media
 * toggle, the image count and publishing; the server enforces every ceiling regardless. The
 * adults-only flag is manual until a story is marked, then inherited from that story and locked.
 */
const NewsPostEditorScreen = () => {
  const { t } = useTranslation();
  useBackButtonHandler({ showWebBackButton: true });
  const navigation = useNavigation<Navigation>();
  const route = useRoute<Route>();
  // The Timeline `+` may open the composer with no server picked yet: params are then absent.
  const { serverId: routeServerId, postId } = route.params ?? {};
  const db = useDrizzle();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const [servers, setServers] = useState<ServerSelect[]>([]);
  const [server, setServer] = useState<ServerSelect | null>(null);
  const [serverMissing, setServerMissing] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadedPostId, setLoadedPostId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [storyChoices, setStoryChoices] = useState<StorySelect[]>([]);
  const [storyId, setStoryId] = useState<string | null>(null);
  const [storyQuery, setStoryQuery] = useState('');
  const [localUsername, setLocalUsername] = useState<string | null>(null);
  const [manualNsfw, setManualNsfw] = useState(false);
  const [existing, setExisting] = useState<ExistingAttachment[]>([]);
  const [staged, setStaged] = useState<StagedNewsImage[]>([]);
  const [addMedia, setAddMedia] = useState(false);
  const [postStatus, setPostStatus] = useState<OwnNewsPost['status'] | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useScreenHeader({
    target: 'parent',
    title: postId ? t('news_editor_edit_title') : t('news_editor_new_title'),
  });

  // The selected server's plan, asked before the form is judged against it. Only the plan section
  // below reads this: switching servers keeps the typed title, body and staged images as they are.
  const { plan, loaded: planLoaded } = useNewsPostPlan(server);
  const limits = newsPostPlanLimits(plan);

  const stagedRef = useRef<StagedNewsImage[]>([]);
  useEffect(() => {
    stagedRef.current = staged;
  }, [staged]);
  useEffect(
    () => () => {
      // Leaving without saving drops the staged copies; uploaded ones were already cleared.
      for (const image of stagedRef.current) {
        mediaFileService.deleteLocal(image.localPath);
      }
    },
    [],
  );

  // Which servers may be posted to: the ones this device is signed in to (a routed one is kept
  // even without a live token, as the management flow opened it deliberately). The routed server
  // is only the starting selection - creating from the Timeline may start with none picked.
  useEffect(() => {
    let alive = true;
    void (async () => {
      setLocalUsername(useUserSettingsStore.getState().username);
      const all = await createServerService(db).getAllServers();
      if (!alive) return;
      const logged = all.filter((candidate) => Boolean(getServerAccessToken(candidate.id)));
      const routed = routeServerId
        ? all.find((candidate) => candidate.id === routeServerId)
        : undefined;
      if (routeServerId && !routed) {
        setServerMissing(true);
        return;
      }
      const initial = routed ?? logged[0];
      if (!initial) {
        setServerMissing(true);
        return;
      }
      setServers(
        logged.some((candidate) => candidate.id === initial.id) ? logged : [initial, ...logged],
      );
      setServer(initial);
    })();
    return () => {
      alive = false;
    };
  }, [db, routeServerId]);

  // What belongs to the selected server: its markable stories, and (once) the post being edited.
  // Changing the server re-runs this alone - the title, body and staged images above are not
  // touched, and nothing here remounts the screen: only the story choices and the plan re-read.
  const loadedPostRef = useRef(false);
  useEffect(() => {
    if (!server) return;
    let alive = true;
    void (async () => {
      // Own stories of this server: written here under the local account's id, or pulled from the
      // server under the server account's id. A collaborator's story carries neither - and the
      // server revalidates ownership on save either way.
      const localUserId = useUserSettingsStore.getState().userId;
      const ownerIds = [...new Set([localUserId, server.idUser].filter(Boolean))] as string[];
      const base = and(eq(stories.serverId, server.id), eq(stories.isDeleted, false));
      const choiceRows = await db
        .select()
        .from(stories)
        .where(ownerIds.length > 0 ? and(base, inArray(stories.userId, ownerIds)) : base);
      if (!alive) return;
      setStoryChoices(choiceRows);
      if (!postId) {
        // A story marked on another server does not belong to this one.
        setStoryId(null);
        setLoadedPostId('new');
        return;
      }
      if (loadedPostRef.current) return;
      loadedPostRef.current = true;
      try {
        const post = await newsPostApiService.getMine(server, postId);
        if (!alive) return;
        setTitle(post.title);
        setBody(post.body);
        setStoryId(post.referencedStoryId);
        setPostStatus(post.status);
        // The stored flag is the manual one; with a story marked the effective value is the story's.
        setManualNsfw(post.isNsfw);
        setExisting(
          post.attachments.map((attachment) => ({
            hash: attachment.hash,
            mimeType: attachment.mimeType,
            sizeBytes: attachment.sizeBytes,
            caption: attachment.caption,
          })),
        );
        if (post.attachments.length > 0) setAddMedia(true);
        setLoadedPostId(post.id);
      } catch (error) {
        logger.error('NewsPostEditorScreen: failed to load the post.', error);
        if (alive) setLoadFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [db, server, postId]);

  const selectedStory = useMemo(
    () => storyChoices.find((story) => story.id === storyId) ?? null,
    [storyChoices, storyId],
  );

  // A marked story is named by its title and its owner's @name, the way it reads everywhere else:
  // pulled stories carry the server account's name, local ones this device's username.
  const ownerNameFor = (story: StorySelect): string =>
    storyOwnerName({
      storyUserId: story.userId,
      serverIdUser: server?.idUser ?? null,
      serverUserName: server?.userName ?? null,
      localUsername,
    });

  const filteredStoryChoices = useMemo(
    () => filterStoriesByQuery(storyChoices, storyQuery, ownerNameFor),
    // ownerNameFor reads server/localUsername, both named here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [storyChoices, storyQuery, server, localUsername],
  );
  const effectiveNsfw = selectedStory ? selectedStory.isNsfw : manualNsfw;

  const source = server ? ({ kind: 'server', server } as const) : null;

  const publishBlocked = limits.publishLimitReached && postStatus !== 'published';

  // Turning media off drops the staged copies with it: what is not shown must not be uploaded.
  const toggleMedia = (value: boolean) => {
    if (!value) {
      for (const image of staged) mediaFileService.deleteLocal(image.localPath);
      setStaged([]);
    }
    setAddMedia(value);
  };

  const pickImages = async () => {
    if (busy) return;
    if (!limits.imagesAllowed) {
      setFormError(t('news_editor_no_images_in_plan'));
      return;
    }
    try {
      const assets = await mediaFileService.pickImages();
      if (!assets) return;
      const picked: StagedNewsImage[] = [];
      for (const asset of assets) {
        const imported = await mediaFileService.importAsset(STAGING_ID, asset);
        picked.push({
          hash: imported.hash,
          mimeType: imported.mimeType,
          sizeBytes: imported.sizeBytes,
          fileName: imported.fileName,
          localPath: imported.localPath,
          previewUri: asset.uri,
        });
      }
      // The plan the server reported shapes what may be staged, before anything is uploaded:
      // the count and the per-post media bytes. The server re-judges both on save regardless.
      const room =
        limits.maxImagesPerPost === null
          ? picked.length
          : Math.max(0, limits.maxImagesPerPost - existing.length - staged.length);
      const accepted = picked.slice(0, room);
      for (const image of picked.slice(room)) mediaFileService.deleteLocal(image.localPath);
      if (accepted.length < picked.length) {
        setFormError(
          t('news_editor_images_limit', {
            count: limits.maxImagesPerPost ?? picked.length,
          }),
        );
      }
      const bytesChosen =
        existing.reduce((sum, attachment) => sum + attachment.sizeBytes, 0) +
        staged.reduce((sum, image) => sum + image.sizeBytes, 0) +
        accepted.reduce((sum, image) => sum + image.sizeBytes, 0);
      if (limits.maxMediaBytesPerPost !== null && bytesChosen > limits.maxMediaBytesPerPost) {
        for (const image of accepted) mediaFileService.deleteLocal(image.localPath);
        setFormError(t('news_editor_media_too_large'));
        return;
      }
      setStaged((current) => [...current, ...accepted]);
    } catch (error) {
      if (error instanceof UnsupportedMediaError) {
        AppAlert.alert(t('news_editor_new_title'), t('news_editor_unsupported_image'));
      } else {
        logger.error('NewsPostEditorScreen: failed to pick images.', error);
        AppAlert.alert(t('news_editor_new_title'), t('news_editor_pick_failed'));
      }
    }
  };

  const save = async (publish: boolean) => {
    if (!server || busy) return;
    if (!title.trim() || !body.trim()) {
      setFormError(t('news_editor_required'));
      return;
    }
    if (publish && publishBlocked) {
      setFormError(t('news_editor_posts_limit_reached', { limit: limits.maxPostsPerDay ?? 0 }));
      return;
    }
    setFormError(null);
    setBusy(true);
    try {
      const attachments: NewsPostAttachmentInput[] = [
        ...existing.map((attachment, index) => ({
          hash: attachment.hash,
          mimeType: attachment.mimeType,
          sizeBytes: attachment.sizeBytes,
          sortOrder: index,
          caption: attachment.caption,
        })),
        ...staged.map((image, index) => ({
          hash: image.hash,
          mimeType: image.mimeType,
          sizeBytes: image.sizeBytes,
          sortOrder: existing.length + index,
          caption: null,
        })),
      ];
      const input = {
        title: title.trim(),
        body: body.trim(),
        isNsfw: manualNsfw,
        referencedStoryId: storyId,
        attachments,
      };
      const saved = postId
        ? await newsPostApiService.update(server, postId, input)
        : await newsPostApiService.create(server, input);

      if (staged.length > 0) {
        const hashes = [...new Set(staged.map((image) => image.hash))];
        const status = await newsPostApiService.blobStatus(server, saved.id, hashes);
        for (const image of staged) {
          if (status.missing.includes(image.hash)) {
            await newsPostApiService.uploadImage(server, saved.id, image);
          }
          mediaFileService.deleteLocal(image.localPath);
        }
        setStaged([]);
      }

      if (publish) {
        await newsPostApiService.publish(server, saved.id);
        // The feed behind this screen re-reads just this server's posts, as a remote
        // publication would tell it to.
        entityEventEmitter.emit(NEWS_CHANGED, server.id);
      }
      navigation.goBack();
    } catch (error) {
      logger.error('NewsPostEditorScreen: failed to save the post.', error);
      const serverMessage = (error as { response?: { data?: { message?: string } } })?.response
        ?.data?.message;
      AppAlert.alert(
        t('news_editor_new_title'),
        isOfflineError(error) ? t('news_offline') : (serverMessage ?? t('news_editor_save_failed')),
      );
    } finally {
      setBusy(false);
    }
  };

  const removePost = () => {
    if (!server || !postId || busy) return;
    AppAlert.alert(t('news_editor_delete_title'), t('news_editor_delete_confirm'), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('news_editor_delete'),
        style: 'destructive',
        onPress: () => {
          setBusy(true);
          newsPostApiService
            .remove(server, postId)
            .then(() => navigation.goBack())
            .catch((error) => {
              logger.error('NewsPostEditorScreen: failed to delete the post.', error);
              AppAlert.alert(t('news_editor_delete_title'), t('news_editor_delete_failed'));
            })
            .finally(() => setBusy(false));
        },
      },
    ]);
  };

  if (serverMissing || loadFailed) {
    return (
      <ScreenError
        message={t(serverMissing ? 'server_not_found' : 'news_post_not_found')}
        onGoBack={() => navigation.goBack()}
      />
    );
  }
  if (!server || loadedPostId === null) {
    return <ScreenLoading message={t('loading')} />;
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      {!postId && servers.length > 0 ? (
        <>
          <Text style={styles.label}>{t('news_editor_server_label')}</Text>
          <View style={styles.chips}>
            {servers.map((candidate) => {
              const selected = candidate.id === server.id;
              return (
                <Pressable
                  key={candidate.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  testID={`news-editor-server-${candidate.id}`}
                  disabled={busy}
                  onPress={() => setServer(candidate)}
                  style={({ pressed }) => [
                    styles.chip,
                    { borderColor: selected ? colors.primary : colors.border },
                    selected && { backgroundColor: colors.primary },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    style={[styles.chipText, { color: selected ? colors.onPrimary : colors.text }]}
                  >
                    {serverDisplayName(candidate, t)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </>
      ) : null}

      {planLoaded && plan ? (
        <NewsPostPlanQuota limits={limits} publishBlocked={publishBlocked} />
      ) : null}

      <Text style={styles.label}>{t('news_editor_title_label')}</Text>
      <TextInput
        style={styles.input}
        value={title}
        onChangeText={setTitle}
        placeholder={t('news_editor_title_placeholder')}
        placeholderTextColor={colors.textSecondary}
        maxLength={200}
        testID="news-editor-title"
        editable={!busy}
      />

      <Text style={styles.label}>{t('news_editor_body_label')}</Text>
      <TextInput
        style={[styles.input, styles.bodyInput]}
        value={body}
        onChangeText={setBody}
        placeholder={t('news_editor_body_placeholder')}
        placeholderTextColor={colors.textSecondary}
        multiline
        testID="news-editor-body"
        editable={!busy}
      />

      <NewsPostStoryPicker
        storyChoices={storyChoices}
        filteredStoryChoices={filteredStoryChoices}
        storyId={storyId}
        storyQuery={storyQuery}
        busy={busy}
        ownerNameFor={ownerNameFor}
        onStoryQueryChange={setStoryQuery}
        onSelectStory={setStoryId}
      />

      <Text style={styles.label}>{t('news_editor_adult_label')}</Text>
      <Pressable
        accessibilityRole="switch"
        accessibilityState={{ checked: effectiveNsfw, disabled: !!selectedStory }}
        accessibilityLabel={t('news_editor_adult_label')}
        testID="news-editor-adult"
        disabled={!!selectedStory || busy}
        onPress={() => setManualNsfw((current) => !current)}
        style={({ pressed }) => [
          styles.toggleRow,
          { borderColor: colors.border },
          pressed && !selectedStory && styles.pressed,
        ]}
      >
        <Ionicons
          name={effectiveNsfw ? 'eye-off-outline' : 'eye-outline'}
          size={20}
          color={selectedStory ? colors.textSecondary : colors.primary}
        />
        <Text style={[styles.toggleText, { color: colors.text }]}>
          {selectedStory
            ? t('news_editor_adult_inherited', { title: selectedStory.title })
            : effectiveNsfw
              ? t('news_editor_adult_on')
              : t('news_editor_adult_off')}
        </Text>
      </Pressable>

      <NewsPostImagesSection
        existing={existing}
        staged={staged}
        source={source}
        loadedPostId={loadedPostId}
        addMedia={addMedia}
        imagesAllowed={limits.imagesAllowed}
        busy={busy}
        onToggleMedia={toggleMedia}
        onRemoveExisting={(hash) =>
          setExisting((current) => current.filter((item) => item.hash !== hash))
        }
        onRemoveStaged={(localPath) => {
          mediaFileService.deleteLocal(localPath);
          setStaged((current) => current.filter((item) => item.localPath !== localPath));
        }}
        onPick={() => void pickImages()}
      />
      {formError ? <Text style={styles.formError}>{formError}</Text> : null}

      <View style={styles.actions}>
        <Button
          variant="secondary"
          onPress={() => void save(false)}
          disabled={busy}
          testID="news-editor-save-draft"
        >
          {t('news_editor_save_draft')}
        </Button>
        <Button
          onPress={() => void save(true)}
          disabled={busy || publishBlocked}
          testID="news-editor-publish"
        >
          {t('news_editor_publish')}
        </Button>
      </View>
      {busy ? <ActivityIndicator style={styles.busy} testID="news-editor-busy" /> : null}

      {postId ? (
        <Button
          variant="danger"
          icon="trash-outline"
          onPress={removePost}
          disabled={busy}
          testID="news-editor-delete"
        >
          {t('news_editor_delete')}
        </Button>
      ) : null}
    </ScrollView>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    ...commonScreenStyleDefs(colors),
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 20, paddingBottom: 60 },
    label: { fontSize: 16, fontWeight: 'bold', color: colors.text, marginTop: 22, marginBottom: 8 },
    input: {
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      borderRadius: 8,
      padding: 12,
      fontSize: 15,
      color: colors.text,
    },
    bodyInput: { minHeight: 160, textAlignVertical: 'top' },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    chipText: { fontSize: 14, fontWeight: '600' },
    pressed: { opacity: 0.7 },
    toggleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      borderWidth: 1,
      borderRadius: 10,
      padding: 12,
    },
    toggleText: { fontSize: 15 },
    formError: { color: colors.error, fontSize: 14, marginTop: 16 },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 24, marginBottom: 12 },
    busy: { marginVertical: 8 },
  });

export default NewsPostEditorScreen;
