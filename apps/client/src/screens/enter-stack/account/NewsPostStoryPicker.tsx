import { useTranslation } from 'react-i18next';
import { StyleSheet, Text } from 'react-native';
import { SingleSelectPill } from '@/src/components/common/inputs/MultiSelectPill/MultiSelectPill';
import type { StorySelect } from '@/src/db/schemas/stories';
import type { ThemeColors } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';

/**
 * Marking one of the author's own stories on the post: the same searchable select as the server
 * one above it. The modal's search matches the label, which carries the owner's @name, so title
 * and owner are searched alike; choosing the marked story again clears the mark back to none.
 * Its own section because the choices are the part of the form that belongs to the server -
 * switching servers re-reads them here alone.
 */
const NewsPostStoryPicker = ({
  storyChoices,
  storyId,
  busy,
  ownerNameFor,
  onSelectStory,
}: {
  storyChoices: StorySelect[];
  storyId: string | null;
  busy: boolean;
  ownerNameFor: (story: StorySelect) => string;
  onSelectStory: (storyId: string | null) => void;
}) => {
  const { t } = useTranslation();
  const styles = useThemedStyles(createStyles);

  return (
    <>
      <SingleSelectPill
        label={t('news_editor_story_label')}
        options={storyChoices.map((story) => ({
          label: ownerNameFor(story) ? `${story.title} (@${ownerNameFor(story)})` : story.title,
          value: story.id,
        }))}
        value={storyId}
        onValueChange={onSelectStory}
        placeholder={t('news_editor_story_none')}
        searchPlaceholder={t('news_editor_story_search_placeholder')}
        noOptionsText={t('news_editor_story_search_empty')}
        allowDeselect
        disabled={busy || storyChoices.length === 0}
        testID="news-editor-story-select"
        style={styles.section}
      />
      {storyChoices.length === 0 ? (
        <Text style={styles.hint}>{t('news_editor_story_none_hint')}</Text>
      ) : null}
    </>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    // The section rhythm the pill's own label does not carry: the gap above it, and no gap below
    // beyond the next label's own marginTop.
    section: { marginTop: 22, marginBottom: 0 },
    hint: { fontSize: 13, color: colors.textSecondary, marginTop: 8 },
  });

export default NewsPostStoryPicker;
