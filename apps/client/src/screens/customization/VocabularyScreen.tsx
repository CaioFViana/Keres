import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import { Button, SingleSelectPill, TextInput } from '@/src/components/common';
import FormActions from '@/src/components/common/controls/FormActions/FormActions';
import KeyboardAwareScreen from '@/src/components/layout/KeyboardAwareScreen/KeyboardAwareScreen';
import ArcMediumChanges from '@/src/components/features/arcs/ArcMediumChanges';
import { useDrizzle } from '@/src/db';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useScreenTour } from '@/src/hooks/guides/useScreenTour';
import { useStoryArcs } from '@/src/hooks/story/useStoryArcs';
import { useStoryRole } from '@/src/hooks/story/useStoryRole';
import { createStoryArcService } from '@/src/services/storymanagement/scenes-chapters/StoryArcService';
import { useUserSettingsStore } from '@/src/state/app/userSettingsStore';
import type { StorySettingsStackParamList } from '@/src/navigation/stacks/StorySettingsStack';
import { createStoryService } from '@/src/services/storymanagement/story-lifecycle/StoryService';
import { useStoryStore } from '@/src/state/story/storyStore';
import { useTheme } from '@/src/theme';
import { getCommonContainerStyles } from '@/src/theme/commonStyles';
import { AppAlert } from '@/src/state/ui/AppAlert';
import {
  STORY_VOCABULARY_ENTITY_TYPES,
  type GrammaticalGender,
  type StoryVocabulary,
  type StoryVocabularyEntityType,
} from '@keres/shared/entities/story/Story';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import GuideAnchor from '@/src/components/features/guides/GuideAnchor';
import { logger } from '@/src/utils/logging/logger';

type VocabularyNavigation = NativeStackNavigationProp<StorySettingsStackParamList, 'Vocabulary'>;
type DraftTerms = Record<
  StoryVocabularyEntityType,
  {
    singular: string;
    plural: string;
    grammaticalGender: GrammaticalGender;
  }
>;

const EMPTY_TERMS: DraftTerms = {
  Character: { singular: '', plural: '', grammaticalGender: 'masculine' },
  Location: { singular: '', plural: '', grammaticalGender: 'feminine' },
  Chapter: { singular: '', plural: '', grammaticalGender: 'masculine' },
  Scene: { singular: '', plural: '', grammaticalGender: 'feminine' },
  Event: { singular: '', plural: '', grammaticalGender: 'masculine' },
  Item: { singular: '', plural: '', grammaticalGender: 'masculine' },
  WorldRule: { singular: '', plural: '', grammaticalGender: 'feminine' },
  Choice: { singular: '', plural: '', grammaticalGender: 'feminine' },
  Arc: { singular: '', plural: '', grammaticalGender: 'masculine' },
};

/** The catalog names each entity type in snake_case; the type itself is PascalCase (`WorldRule`). */
function vocabularyTermKey(type: StoryVocabularyEntityType): string {
  return `vocabulary_term_${type.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()}`;
}

function languageFamily(language: string | undefined): 'pt' | 'en' {
  return language?.toLowerCase().startsWith('pt') ? 'pt' : 'en';
}

function draftFromVocabulary(vocabulary: StoryVocabulary | null): DraftTerms {
  return Object.fromEntries(
    STORY_VOCABULARY_ENTITY_TYPES.map((type) => [
      type,
      vocabulary?.terms[type] ?? EMPTY_TERMS[type],
    ]),
  ) as DraftTerms;
}

interface VocabularyTermCardProps {
  type: StoryVocabularyEntityType;
  term: DraftTerms[StoryVocabularyEntityType];
  language: 'pt' | 'en';
  editable: boolean;
  onChange: (
    type: StoryVocabularyEntityType,
    field: keyof DraftTerms[StoryVocabularyEntityType],
    value: string,
  ) => void;
}

/**
 * Keeps an actively edited field mounted while the draft in the parent changes.
 * Only the card whose term changed needs to render again, including its default-term hint.
 */
const VocabularyTermCard = memo(
  ({ type, term, language, editable, onChange }: VocabularyTermCardProps) => {
    const { t } = useTranslation();
    const { colors } = useTheme();
    const styles = useMemo(
      () =>
        StyleSheet.create({
          card: {
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 8,
            backgroundColor: colors.card,
            padding: 12,
            marginTop: 14,
          },
          title: { color: colors.text, fontSize: 16, fontWeight: '700', marginBottom: 10 },
          fields: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
          column: { flex: 1, minWidth: 0 },
          gender: { width: 136 },
          label: { color: colors.textSecondary, fontSize: 12, marginBottom: 5 },
          empty: { color: colors.textSecondary, fontSize: 12, marginTop: 8 },
        }),
      [colors],
    );

    return (
      <View style={styles.card}>
        <Text style={styles.title}>{t(vocabularyTermKey(type))}</Text>
        <View style={styles.fields}>
          <View style={styles.column}>
            <Text style={styles.label}>{t('vocabulary_singular')}</Text>
            <TextInput
              testID={`vocabulary-${type}-singular`}
              value={term.singular}
              onChangeText={(value) => onChange(type, 'singular', value)}
              editable={editable}
            />
          </View>
          <View style={styles.column}>
            <Text style={styles.label}>{t('vocabulary_plural')}</Text>
            <TextInput
              testID={`vocabulary-${type}-plural`}
              value={term.plural}
              onChangeText={(value) => onChange(type, 'plural', value)}
              editable={editable}
            />
          </View>
          {language === 'pt' && (
            <View style={styles.gender}>
              <Text style={styles.label}>{t('vocabulary_gender')}</Text>
              <SingleSelectPill
                value={term.grammaticalGender}
                onValueChange={(value) =>
                  onChange(type, 'grammaticalGender', (value ?? 'neutral') as GrammaticalGender)
                }
                options={[
                  { value: 'masculine', label: t('vocabulary_gender_masculine') },
                  { value: 'feminine', label: t('vocabulary_gender_feminine') },
                  { value: 'neutral', label: t('vocabulary_gender_neutral') },
                ]}
                disabled={!editable}
                style={{ marginBottom: 0 }}
              />
            </View>
          )}
        </View>
        {/*
         * Keep this node mounted. On web, inserting it when the first character is typed made the
         * controlled native input lose its DOM focus. Visibility is presentation, not structure.
         */}
        <Text
          testID={`vocabulary-${type}-default-hint`}
          style={[styles.empty, term.singular || term.plural ? { opacity: 0 } : null]}
          accessibilityElementsHidden={Boolean(term.singular || term.plural)}
        >
          {t('vocabulary_default_term_hint')}
        </Text>
      </View>
    );
  },
);
VocabularyTermCard.displayName = 'VocabularyTermCard';

const VocabularyScreen = () => {
  useBackButtonHandler({ showWebBackButton: true });
  useScreenTour('Vocabulary');
  const { t, i18n } = useTranslation();
  const { colors } = useTheme();
  const drizzleDb = useDrizzle();
  const navigation = useNavigation<VocabularyNavigation>();
  const { selectedStory, setSelectedStory } = useStoryStore();
  const selectedStoryId = selectedStory?.id;
  // Inside an Arc this screen edits that Arc's own terms; in the every-Arc view it edits the story's.
  const { activeArc } = useStoryArcs();
  const { userId } = useUserSettingsStore();
  const arcScope = activeArc;
  const selectedStoryVocabulary = arcScope
    ? arcScope.vocabulary
    : (selectedStory?.vocabulary ?? null);
  const { canEdit, canManageStoryPolicy } = useStoryRole(selectedStory?.id);
  const canEditTerms = arcScope ? canEdit : canManageStoryPolicy;
  const [language, setLanguage] = useState<'pt' | 'en'>(() => languageFamily(i18n.language));
  const [terms, setTerms] = useState<DraftTerms>(() => draftFromVocabulary(null));
  const [saving, setSaving] = useState(false);
  const loadedDraftRef = useRef<string | null>(null);
  const vocabularySignature = JSON.stringify(selectedStoryVocabulary);

  useScreenHeader({
    target: 'parent',
    title: t('vocabulary_title'),
  });

  useEffect(() => {
    if (!selectedStoryId) {
      loadedDraftRef.current = null;
      return;
    }
    const draftKey = `${selectedStoryId}:${arcScope?.id ?? 'story'}:${vocabularySignature}`;
    if (loadedDraftRef.current === draftKey) return;
    loadedDraftRef.current = draftKey;
    setLanguage(selectedStoryVocabulary?.language ?? languageFamily(i18n.language));
    setTerms(draftFromVocabulary(selectedStoryVocabulary));
  }, [arcScope?.id, i18n.language, selectedStoryId, selectedStoryVocabulary, vocabularySignature]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        intro: { color: colors.textSecondary, lineHeight: 20, marginBottom: 12 },
        medium: { marginBottom: 18 },
        scope: { color: colors.text, fontWeight: '700', lineHeight: 20, marginBottom: 18 },
        languageLabel: { color: colors.text, fontWeight: '700', marginBottom: 6 },
        languageHint: { color: colors.textSecondary, fontSize: 12, lineHeight: 17, marginTop: 8 },
        // flexGrow only — `flex: 1` on the scroll content (via common.container) pins height to the
        // viewport and prevents scrolling past the first few vocabulary cards.
        content: { flexGrow: 1, paddingBottom: 40 },
        formActions: { marginBottom: 24 },
        footerSpacer: { height: 10 },
        secondaryButton: {
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.border,
        },
        secondaryButtonText: { color: colors.text, fontWeight: '700', fontSize: 16 },
      }),
    [colors],
  );

  const setTerm = useCallback(
    (
      type: StoryVocabularyEntityType,
      field: keyof DraftTerms[StoryVocabularyEntityType],
      value: string,
    ) => {
      setTerms((current) => ({ ...current, [type]: { ...current[type], [field]: value } }));
    },
    [],
  );

  const handleSave = useCallback(async () => {
    if (!selectedStory || !canEditTerms) return;
    const entries = STORY_VOCABULARY_ENTITY_TYPES.map((type) => [type, terms[type]] as const);
    if (entries.some(([, term]) => Boolean(term.singular.trim()) !== Boolean(term.plural.trim()))) {
      AppAlert.alert(t('error'), t('vocabulary_term_pair_required'));
      return;
    }
    const configured = Object.fromEntries(
      entries.flatMap(([type, term]) => {
        const singular = term.singular.trim();
        const plural = term.plural.trim();
        return singular && plural
          ? [[type, { singular, plural, grammaticalGender: term.grammaticalGender }]]
          : [];
      }),
    ) as StoryVocabulary['terms'];
    const vocabulary: StoryVocabulary | null =
      Object.keys(configured).length === 0 ? null : { version: 1, language, terms: configured };
    try {
      setSaving(true);
      if (arcScope) {
        await createStoryArcService(drizzleDb).updateArc(
          userId ?? selectedStory.userId,
          arcScope.id,
          {
            vocabulary,
          },
        );
      } else {
        await createStoryService(drizzleDb).updateStory(selectedStory.userId, selectedStory.id, {
          vocabulary,
        });
        setSelectedStory({ ...selectedStory, vocabulary });
      }
      AppAlert.alert(t('success'), t('vocabulary_saved'));
      navigation.goBack();
    } catch (error) {
      logger.error('Failed to save story vocabulary:', error);
      AppAlert.alert(t('error'), t('vocabulary_save_failed'));
    } finally {
      setSaving(false);
    }
  }, [
    arcScope,
    canEditTerms,
    drizzleDb,
    language,
    navigation,
    selectedStory,
    setSelectedStory,
    t,
    terms,
    userId,
  ]);

  const common = getCommonContainerStyles(colors);
  if (!selectedStory) return <View style={common.container} />;

  return (
    <KeyboardAwareScreen style={common.container} contentContainerStyle={styles.content}>
      <GuideAnchor screen="Vocabulary" part="terms">
        <Text style={styles.intro}>{t('vocabulary_intro')}</Text>
        <Text style={styles.scope} testID="vocabulary-scope">
          {arcScope
            ? t('vocabulary_scope_arc', { arc: arcScope.title })
            : t('vocabulary_scope_story')}
        </Text>
        {arcScope ? (
          <View style={styles.medium} testID="vocabulary-medium">
            <Text style={styles.languageHint}>
              {t('vocabulary_medium_arc', { medium: t(`arc_medium_${arcScope.medium}`) })}
            </Text>
            <ArcMediumChanges
              medium={arcScope.medium}
              language={languageFamily(i18n.language)}
              termsOnly
            />
          </View>
        ) : (
          <Text style={styles.languageHint} testID="vocabulary-medium">
            {t('vocabulary_medium_story')}
          </Text>
        )}
        <Text style={styles.languageLabel}>{t('vocabulary_language')}</Text>
        <SingleSelectPill
          value={language}
          onValueChange={(value) => setLanguage((value ?? 'en') as 'pt' | 'en')}
          options={[
            { value: 'pt', label: t('language_portuguese') },
            { value: 'en', label: t('language_english') },
          ]}
          disabled={!canEditTerms}
        />
        <Text style={styles.languageHint}>{t('vocabulary_language_hint')}</Text>
        {STORY_VOCABULARY_ENTITY_TYPES.map((type) => (
          <VocabularyTermCard
            key={type}
            type={type}
            term={terms[type]}
            language={language}
            editable={canEditTerms}
            onChange={setTerm}
          />
        ))}
        {canEditTerms && (
          <FormActions stackOnCompact style={styles.formActions}>
            <Button
              style={styles.secondaryButton}
              onPress={() => setTerms(draftFromVocabulary(null))}
            >
              <Text style={styles.secondaryButtonText}>{t('vocabulary_use_defaults')}</Text>
            </Button>
            <Button style={styles.secondaryButton} onPress={() => navigation.goBack()}>
              <Text style={styles.secondaryButtonText}>{t('cancel')}</Text>
            </Button>
            <Button onPress={handleSave} disabled={saving}>
              {t('save')}
            </Button>
          </FormActions>
        )}
        <View testID="vocabulary-footer-spacer" style={styles.footerSpacer} />
      </GuideAnchor>
    </KeyboardAwareScreen>
  );
};

export default VocabularyScreen;
