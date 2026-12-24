import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import TextInput from '@/src/components/common/inputs/TextInput/TextInput';
import type { StorySelect } from '@/src/db/schemas/stories';
import { useTheme, type ThemeColors } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';

/**
 * Marking one of the author's own stories on the post: the search field, the "no story" chip and
 * one chip per story of the selected server. Its own section because the choices are the part of
 * the form that belongs to the server - switching servers re-reads them here alone.
 */
const NewsPostStoryPicker = ({
  storyChoices,
  filteredStoryChoices,
  storyId,
  storyQuery,
  busy,
  ownerNameFor,
  onStoryQueryChange,
  onSelectStory,
}: {
  storyChoices: StorySelect[];
  filteredStoryChoices: StorySelect[];
  storyId: string | null;
  storyQuery: string;
  busy: boolean;
  ownerNameFor: (story: StorySelect) => string;
  onStoryQueryChange: (value: string) => void;
  onSelectStory: (storyId: string | null) => void;
}) => {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  return (
    <>
      <Text style={styles.label}>{t('news_editor_story_label')}</Text>
      {storyChoices.length > 0 ? (
        <TextInput
          value={storyQuery}
          onChangeText={onStoryQueryChange}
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
          onPress={() => onSelectStory(null)}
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
              onPress={() => onSelectStory(story.id)}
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
    </>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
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
  });

export default NewsPostStoryPicker;
