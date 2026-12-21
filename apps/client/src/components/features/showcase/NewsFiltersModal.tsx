import React from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Button from '@/src/components/common/controls/Button/Button';
import ThemedSwitch from '@/src/components/common/controls/ThemedSwitch/ThemedSwitch';
import MultiSelectPill from '@/src/components/common/inputs/MultiSelectPill/MultiSelectPill';
import ModalHeader from '@/src/components/layout/ModalHeader/ModalHeader';
import ResponsiveModal from '@/src/components/layout/ResponsiveModal/ResponsiveModal';
import { useTheme } from '@/src/theme';

interface PickOption {
  label: string;
  value: string;
}

/** The Timeline's own narrowing, offered only on that tab: favourites, and named authors/stories. */
interface TimelineSection {
  onlyFavorites: boolean;
  onOnlyFavoritesChange: (value: boolean) => void;
  authorOptions: PickOption[];
  pickedAuthors: string[];
  onPickedAuthorsChange: (selected: string[]) => void;
  storyOptions: PickOption[];
  pickedStories: string[];
  onPickedStoriesChange: (selected: string[]) => void;
  postOptions: PickOption[];
  pickedPosts: string[];
  onPickedPostsChange: (selected: string[]) => void;
}

interface NewsFiltersModalProps {
  visible: boolean;
  onClose: () => void;
  /** Every server the feed can come from, as picker options. */
  options: { label: string; value: string }[];
  /** The servers currently included (all of them when the feed is not narrowed). */
  selected: string[];
  onChange: (selected: string[]) => void;
  /** Whether the feed is narrowed at all - gates the clear action, like the showcase filters'. */
  narrowed: boolean;
  onClear: () => void;
  /** The Timeline section; absent on the News tab, where favourites do not apply. */
  timeline?: TimelineSection;
}

/**
 * The news filters - which servers the aggregated feed reads - kept out of the way of the list
 * behind the "Filters" button, in the same modal the showcase filters use: each choice narrows
 * the list at once, and the button below only closes the dialog on the result.
 */
const NewsFiltersModal: React.FC<NewsFiltersModalProps> = ({
  visible,
  onClose,
  options,
  selected,
  onChange,
  narrowed,
  onClear,
  timeline,
}) => {
  const { t } = useTranslation();
  const { colors } = useTheme();

  return (
    <ResponsiveModal
      visible={visible}
      onClose={onClose}
      tone="raised"
      inset="roomy"
      maxHeight="86%"
    >
      <ModalHeader title={t('list_filters_button')} onClose={onClose} />
      <ScrollView keyboardShouldPersistTaps="handled" testID="news-filters">
        <MultiSelectPill
          options={options}
          selectedValues={selected}
          onSelectionChange={onChange}
          placeholder={t('news_filter_by_server')}
          label={t('news_filter_by_server')}
          noOptionsText={t('no_servers_available')}
        />
        {timeline ? (
          <>
            <View style={styles.favoritesRow}>
              <Text style={[styles.favoritesLabel, { color: colors.text }]}>
                {t('news_only_favorites')}
              </Text>
              <ThemedSwitch
                value={timeline.onlyFavorites}
                onValueChange={timeline.onOnlyFavoritesChange}
                accessibilityLabel={t('news_only_favorites')}
                testID="news-filter-favorites-only"
              />
            </View>
            <MultiSelectPill
              options={timeline.authorOptions}
              selectedValues={timeline.pickedAuthors}
              onSelectionChange={timeline.onPickedAuthorsChange}
              placeholder={t('news_filter_authors')}
              label={t('news_filter_authors')}
              noOptionsText={t('news_filter_no_options')}
            />
            <MultiSelectPill
              options={timeline.storyOptions}
              selectedValues={timeline.pickedStories}
              onSelectionChange={timeline.onPickedStoriesChange}
              placeholder={t('news_filter_stories')}
              label={t('news_filter_stories')}
              noOptionsText={t('news_filter_no_options')}
            />
            <MultiSelectPill
              options={timeline.postOptions}
              selectedValues={timeline.pickedPosts}
              onSelectionChange={timeline.onPickedPostsChange}
              placeholder={t('news_filter_posts')}
              label={t('news_filter_posts')}
              noOptionsText={t('news_filter_no_options')}
            />
          </>
        ) : null}
      </ScrollView>
      <View style={styles.footer}>
        {narrowed ? (
          <View style={styles.button}>
            <Button
              variant="secondary"
              icon="close-circle-outline"
              onPress={onClear}
              testID="news-filters-clear"
            >
              {t('showcase_filters_clear')}
            </Button>
          </View>
        ) : null}
        <View style={styles.button}>
          <Button onPress={onClose} testID="news-filters-done">
            {t('advanced_search_apply')}
          </Button>
        </View>
      </View>
    </ResponsiveModal>
  );
};

const styles = StyleSheet.create({
  favoritesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  favoritesLabel: { fontSize: 16, fontWeight: '600' },
  footer: { flexDirection: 'row', gap: 10, marginTop: 12 },
  button: { flex: 1 },
});

export default NewsFiltersModal;
