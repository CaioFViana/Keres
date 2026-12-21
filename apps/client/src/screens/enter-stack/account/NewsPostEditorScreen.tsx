import type { NewsPostAttachmentInput } from '@keres/shared';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { and, eq, inArray } from 'drizzle-orm';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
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
import { showcasePostMediaUrl } from '@/src/services/api/ShowcaseApiService';
import { UnsupportedMediaError, mediaFileService } from '@/src/services/media/MediaFileService';
import { createServerService } from '@/src/services/servers/ServerService';
import { useUserSettingsStore } from '@/src/state/app/userSettingsStore';
import { useTheme, type ThemeColors } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { commonScreenStyleDefs } from '@/src/theme/commonStyles';
import { filterStoriesByQuery, storyOwnerName } from './storyChoiceLabel';
import { isOfflineError } from '@/src/services/api/apiClient';
import { logger } from '@/src/utils/logging/logger';

type Route = RouteProp<ServerManagementStackParamList, 'NewsPostEditor'>;
type Navigation = NativeStackNavigationProp<ServerManagementStackParamList, 'NewsPostEditor'>;

/** The staging folder picked images wait in before their upload; not a story, never synced. */
const STAGING_ID = 'news-posts';

interface ExistingAttachment {
  hash: string;
  mimeType: string;
  sizeBytes: number;
  caption: string | null;
}

/**
 * Writing a Timeline post: text, the story it marks when there is one, its images, and whether it
 * is drafted or published. The post lives only on the server - saving goes draft-first, then the
 * missing image bytes follow, then publishing. The adults-only flag is manual until a story is
 * marked, then inherited from that story and locked.
 */
const NewsPostEditorScreen = () => {
  const { t } = useTranslation();
  useBackButtonHandler({ showWebBackButton: true });
  const navigation = useNavigation<Navigation>();
  const route = useRoute<Route>();
  const { serverId, postId } = route.params;
  const db = useDrizzle();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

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
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useScreenHeader({
    target: 'parent',
    title: postId ? t('news_editor_edit_title') : t('news_editor_new_title'),
  });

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

  useEffect(() => {
    let alive = true;
    void (async () => {
      const fetched = await createServerService(db).getServerById(serverId);
      if (!alive) return;
      if (!fetched) {
        setServerMissing(true);
        return;
      }
      setServer(fetched);
      // Own stories of this server: written here under the local account's id, or pulled from the
      // server under the server account's id. A collaborator's story carries neither - and the
      // server revalidates ownership on save either way.
      const localUserId = useUserSettingsStore.getState().userId;
      if (alive) setLocalUsername(useUserSettingsStore.getState().username);
      const ownerIds = [...new Set([localUserId, fetched.idUser].filter(Boolean))] as string[];
      const base = and(eq(stories.serverId, fetched.id), eq(stories.isDeleted, false));
      const [choiceRows] = await Promise.all([
        db
          .select()
          .from(stories)
          .where(ownerIds.length > 0 ? and(base, inArray(stories.userId, ownerIds)) : base),
      ]);
      if (!alive) return;
      setStoryChoices(choiceRows);
      if (postId) {
        try {
          const post = await newsPostApiService.getMine(fetched, postId);
          if (!alive) return;
          setTitle(post.title);
          setBody(post.body);
          setStoryId(post.referencedStoryId);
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
          setLoadedPostId(post.id);
        } catch (error) {
          logger.error('NewsPostEditorScreen: failed to load the post.', error);
          if (alive) setLoadFailed(true);
        }
      } else {
        setLoadedPostId('new');
      }
    })();
    return () => {
      alive = false;
    };
  }, [db, serverId, postId]);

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

  const pickImages = async () => {
    if (busy) return;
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
      setStaged((current) => [...current, ...picked]);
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

      <Text style={styles.label}>{t('news_editor_story_label')}</Text>
      {storyChoices.length > 0 ? (
        <TextInput
          value={storyQuery}
          onChangeText={setStoryQuery}
          placeholder={t('news_editor_story_search_placeholder')}
          placeholderTextColor={colors.textSecondary}
          accessibilityLabel={t('news_editor_story_search_placeholder')}
          accessibilityRole="search"
          autoCapitalize="none"
          autoCorrect={false}
          testID="news-editor-story-search"
          editable={!busy}
          style={styles.input}
        />
      ) : null}
      <View style={styles.chips}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: storyId === null }}
          testID="news-editor-story-none"
          onPress={() => setStoryId(null)}
          style={({ pressed }) => [
            styles.chip,
            { borderColor: storyId === null ? colors.primary : colors.border },
            storyId === null && { backgroundColor: colors.primary },
            pressed && styles.pressed,
          ]}
        >
          <Text
            style={[styles.chipText, { color: storyId === null ? colors.onPrimary : colors.text }]}
          >
            {t('news_editor_story_none')}
          </Text>
        </Pressable>
        {filteredStoryChoices.map((story) => {
          const selected = storyId === story.id;
          return (
            <Pressable
              key={story.id}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              testID={`news-editor-story-${story.id}`}
              onPress={() => setStoryId(story.id)}
              style={({ pressed }) => [
                styles.chip,
                { borderColor: selected ? colors.primary : colors.border },
                selected && { backgroundColor: colors.primary },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.chipText, { color: selected ? colors.onPrimary : colors.text }]}>
                {ownerNameFor(story) ? `${story.title} (@${ownerNameFor(story)})` : story.title}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {storyChoices.length === 0 ? (
        <Text style={styles.hint}>{t('news_editor_story_none_hint')}</Text>
      ) : filteredStoryChoices.length === 0 ? (
        <Text style={styles.hint}>{t('news_editor_story_search_empty')}</Text>
      ) : null}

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

      <Text style={styles.label}>{t('news_editor_images_label')}</Text>
      <View style={styles.previewRow}>
        {existing.map((attachment) =>
          source ? (
            <View key={attachment.hash} style={styles.preview}>
              <Image
                source={{
                  uri: showcasePostMediaUrl(
                    source,
                    loadedPostId === 'new' ? '' : loadedPostId,
                    attachment.hash,
                  ),
                }}
                style={styles.previewImage}
                resizeMode="cover"
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('news_editor_remove_image')}
                testID={`news-editor-remove-existing-${attachment.hash}`}
                onPress={() =>
                  setExisting((current) => current.filter((item) => item.hash !== attachment.hash))
                }
                style={styles.removeBadge}
              >
                <Ionicons name="close-circle" size={22} color={colors.error} />
              </Pressable>
            </View>
          ) : null,
        )}
        {staged.map((image) => (
          <View key={`${image.hash}|${image.localPath}`} style={styles.preview}>
            <Image
              source={{ uri: image.previewUri }}
              style={styles.previewImage}
              resizeMode="cover"
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('news_editor_remove_image')}
              testID={`news-editor-remove-staged-${image.hash}`}
              onPress={() => {
                mediaFileService.deleteLocal(image.localPath);
                setStaged((current) =>
                  current.filter((item) => item.localPath !== image.localPath),
                );
              }}
              style={styles.removeBadge}
            >
              <Ionicons name="close-circle" size={22} color={colors.error} />
            </Pressable>
          </View>
        ))}
      </View>
      <Button
        variant="secondary"
        icon="image-outline"
        onPress={() => void pickImages()}
        testID="news-editor-add-image"
      >
        {t('news_editor_add_image')}
      </Button>
      <Text style={styles.hint}>{t('news_editor_images_hint')}</Text>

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
        <Button onPress={() => void save(true)} disabled={busy} testID="news-editor-publish">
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
    hint: { fontSize: 13, color: colors.textSecondary, marginTop: 8 },
    toggleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      borderWidth: 1,
      borderRadius: 10,
      padding: 12,
    },
    toggleText: { fontSize: 15 },
    previewRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 10 },
    preview: { position: 'relative' },
    previewImage: { width: 96, height: 96, borderRadius: 8 },
    removeBadge: { position: 'absolute', top: -8, right: -8 },
    formError: { color: colors.error, fontSize: 14, marginTop: 16 },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 24, marginBottom: 12 },
    busy: { marginVertical: 8 },
  });

export default NewsPostEditorScreen;
