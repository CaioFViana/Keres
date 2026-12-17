import React from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import Button from '@/src/components/common/controls/Button/Button';
import MultiSelectPill from '@/src/components/common/inputs/MultiSelectPill/MultiSelectPill';
import ModalHeader from '@/src/components/layout/ModalHeader/ModalHeader';
import ResponsiveModal from '@/src/components/layout/ResponsiveModal/ResponsiveModal';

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
}) => {
  const { t } = useTranslation();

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
        />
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
  footer: { flexDirection: 'row', gap: 10, marginTop: 12 },
  button: { flex: 1 },
});

export default NewsFiltersModal;
