import { SingleSelectPill } from '@/src/components/common';
import ThemedSwitch from '@/src/components/common/controls/ThemedSwitch/ThemedSwitch';
import { Ionicons } from '@expo/vector-icons';
import type { GregorianDateDisplayFormat } from '@keres/shared';
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import WelcomeLanguagePicker from './WelcomeLanguagePicker';

interface WelcomePreferencesProps {
  languageOptions: { label: string; value: string }[];
  selectedLanguage: string;
  onLanguageChange: (value: string) => void;
  darkMode: boolean;
  onDarkModeChange: (value: boolean) => void;
  dateDisplayFormat: GregorianDateDisplayFormat;
  onDateDisplayFormatChange: (value: GregorianDateDisplayFormat) => void;
  use24HourTime: boolean;
  onUse24HourTimeChange: (value: boolean) => void;
  suggestLiteraryDevices: boolean;
  onSuggestLiteraryDevicesChange: (value: boolean) => void;
  showTutorials: boolean;
  onShowTutorialsChange: (value: boolean) => void;
  showContextualHelp: boolean;
  onShowContextualHelpChange: (value: boolean) => void;
}

interface ChoiceProps {
  testID: string;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  selected: boolean;
  onPress: () => void;
}

/** One explicit choice, drawn as a chip beside its alternatives: chosen or not at a glance. */
const ChoiceChip: React.FC<ChoiceProps> = ({ testID, icon, label, selected, onPress }) => {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <TouchableOpacity
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[
        styles.chip,
        { backgroundColor: selected ? colors.primaryContainer : colors.surface },
      ]}
    >
      <Ionicons
        name={icon}
        size={17}
        color={selected ? colors.onPrimaryContainer : colors.textSecondary}
      />
      <Text
        style={[
          styles.chipLabel,
          {
            color: selected ? colors.onPrimaryContainer : colors.text,
            fontWeight: selected ? '700' : '600',
          },
        ]}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
};

interface SwitchRowProps {
  testID: string;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  hint: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
}

/** One on/off choice of the guided step: what it is called, what it does now, and how to change it. */
const SwitchRow: React.FC<SwitchRowProps> = ({
  testID,
  icon,
  label,
  hint,
  value,
  onValueChange,
}) => {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.switchRow}>
      <Ionicons name={icon} size={19} color={colors.textSecondary} />
      <View style={styles.switchText}>
        <Text style={[styles.rowLabel, { color: colors.text }]}>{label}</Text>
        <Text style={[styles.hint, { color: colors.textSecondary }]}>{hint}</Text>
      </View>
      <ThemedSwitch value={value} onValueChange={onValueChange} testID={testID} />
    </View>
  );
};

/**
 * The guided preferences of the welcome, under the rows of its step: language in the top bar's own
 * select (a list that grows with the languages, instead of one chip per language here), theme as
 * plain choices, the date and clock formats with the example each one prints, and the switches
 * that decide what helps appear. Nothing here is kept yet - the screen holds these values and
 * creates the profile with them, so skipping the step simply keeps the defaults it started from.
 */
const WelcomePreferences: React.FC<WelcomePreferencesProps> = ({
  languageOptions,
  selectedLanguage,
  onLanguageChange,
  darkMode,
  onDarkModeChange,
  dateDisplayFormat,
  onDateDisplayFormatChange,
  use24HourTime,
  onUse24HourTimeChange,
  suggestLiteraryDevices,
  onSuggestLiteraryDevicesChange,
  showTutorials,
  onShowTutorialsChange,
  showContextualHelp,
  onShowContextualHelpChange,
}) => {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const handleDateDisplayFormatChange = (value: string | null) => {
    if (value === 'iso' || value === 'dmy' || value === 'mdy') {
      onDateDisplayFormatChange(value);
    }
  };

  return (
    <View>
      <View style={styles.section}>
        <View style={styles.sectionTitle}>
          <Ionicons name="language-outline" size={18} color={colors.textSecondary} />
          <Text style={[styles.title, { color: colors.text }]}>{t('select_language')}</Text>
        </View>
        <WelcomeLanguagePicker
          options={languageOptions}
          value={selectedLanguage}
          onValueChange={(value) => {
            if (value) onLanguageChange(value);
          }}
          placeholder={t('select_language')}
        />
      </View>

      <View style={styles.section}>
        <View style={styles.sectionTitle}>
          <Ionicons
            name={darkMode ? 'moon-outline' : 'sunny-outline'}
            size={18}
            color={colors.textSecondary}
          />
          <Text style={[styles.title, { color: colors.text }]}>
            {t('welcome_preferences_theme')}
          </Text>
        </View>
        <View style={styles.chips}>
          <ChoiceChip
            testID="welcome-pref-theme-light"
            icon="sunny-outline"
            label={t('light_mode')}
            selected={!darkMode}
            onPress={() => onDarkModeChange(false)}
          />
          <ChoiceChip
            testID="welcome-pref-theme-dark"
            icon="moon-outline"
            label={t('dark_mode')}
            selected={darkMode}
            onPress={() => onDarkModeChange(true)}
          />
        </View>
      </View>

      <View style={styles.section}>
        <View style={styles.sectionTitle}>
          <Ionicons name="calendar-outline" size={18} color={colors.textSecondary} />
          <Text style={[styles.title, { color: colors.text }]}>{t('date_display_format')}</Text>
        </View>
        <Text style={[styles.hint, styles.sectionHint, { color: colors.textSecondary }]}>
          {t('date_display_format_hint')}
        </Text>
        <SingleSelectPill
          options={[
            { label: t('date_display_format_iso'), value: 'iso' },
            { label: t('date_display_format_dmy'), value: 'dmy' },
            { label: t('date_display_format_mdy'), value: 'mdy' },
          ]}
          value={dateDisplayFormat}
          onValueChange={handleDateDisplayFormatChange}
          placeholder={t('date_display_format')}
        />
      </View>

      <View style={styles.section}>
        <SwitchRow
          testID="welcome-pref-24h"
          icon="time-outline"
          label={t('use_24_hour_time')}
          hint={use24HourTime ? t('use_24_hour_time_on') : t('use_24_hour_time_off')}
          value={use24HourTime}
          onValueChange={onUse24HourTimeChange}
        />
        <SwitchRow
          testID="welcome-pref-literary"
          icon="bulb-outline"
          label={t('suggest_literary_devices')}
          hint={
            suggestLiteraryDevices
              ? t('suggest_literary_devices_on')
              : t('suggest_literary_devices_off')
          }
          value={suggestLiteraryDevices}
          onValueChange={onSuggestLiteraryDevicesChange}
        />
        <SwitchRow
          testID="welcome-pref-tutorials"
          icon="school-outline"
          label={t('show_tutorials')}
          hint={showTutorials ? t('show_tutorials_on') : t('show_tutorials_off')}
          value={showTutorials}
          onValueChange={onShowTutorialsChange}
        />
        <SwitchRow
          testID="welcome-pref-help"
          icon="help-circle-outline"
          label={t('show_contextual_help')}
          hint={showContextualHelp ? t('show_contextual_help_on') : t('show_contextual_help_off')}
          value={showContextualHelp}
          onValueChange={onShowContextualHelpChange}
        />
      </View>
    </View>
  );
};

const createStyles = () =>
  StyleSheet.create({
    section: { marginBottom: 16 },
    sectionTitle: { alignItems: 'center', flexDirection: 'row', gap: 8, marginBottom: 8 },
    title: { fontSize: 16, fontWeight: '700' },
    sectionHint: { marginBottom: 8 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
      alignItems: 'center',
      borderRadius: 999,
      flexDirection: 'row',
      gap: 6,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    chipLabel: { fontSize: 15 },
    switchRow: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingVertical: 8 },
    switchText: { flexGrow: 1, flexShrink: 1 },
    rowLabel: { fontSize: 15, fontWeight: '600' },
    hint: { fontSize: 13, lineHeight: 18, marginTop: 2 },
  });

export default WelcomePreferences;
