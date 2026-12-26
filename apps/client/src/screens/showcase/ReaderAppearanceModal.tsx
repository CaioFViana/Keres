import type { TextSpeed } from '@keres/shared';
import { TEXT_SPEEDS } from '@keres/shared';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import Button from '@/src/components/common/controls/Button/Button';
import ModalHeader from '@/src/components/layout/ModalHeader/ModalHeader';
import ResponsiveModal from '@/src/components/layout/ResponsiveModal/ResponsiveModal';
import type { ThemeColors } from '@/src/theme';
import { space, typography } from '@/src/theme/tokens';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { DOCUMENT_FONT_SCALE_STEP } from '@/src/services/showcase/storyDocumentReader';

const SPEED_LABEL_KEYS: Record<TextSpeed, string> = {
  instant: 'reader_speed_instant',
  fast: 'reader_speed_fast',
  normal: 'reader_speed_normal',
  slow: 'reader_speed_slow',
};

/** Reading appearance: font size for in-app and online documents alike, plus text speed where the reveal applies. */
export default function ReaderAppearanceModal({
  visible,
  title,
  fontScale,
  onChangeFontScale,
  speed,
  onSpeedChange,
  onClose,
}: {
  visible: boolean;
  title: string;
  fontScale: number;
  onChangeFontScale: (delta: number) => void;
  speed?: TextSpeed;
  onSpeedChange?: (speed: TextSpeed) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const styles = useThemedStyles(createStyles);
  return (
    <ResponsiveModal visible={visible} onClose={onClose} inset="compact" tone="raised">
      <ModalHeader title={title} />
      <View style={styles.body}>
        <Text style={styles.title}>{t('reader_text_size')}</Text>
        <View style={styles.row}>
          <Button
            variant="secondary"
            icon="remove"
            accessibilityLabel={t('reader_font_smaller')}
            onPress={() => onChangeFontScale(-DOCUMENT_FONT_SCALE_STEP)}
          />
          <Text style={styles.line}>{`${Math.round(fontScale * 100)}%`}</Text>
          <Button
            variant="secondary"
            icon="add"
            accessibilityLabel={t('reader_font_bigger')}
            onPress={() => onChangeFontScale(DOCUMENT_FONT_SCALE_STEP)}
          />
        </View>
        {speed && onSpeedChange ? (
          <>
            <Text style={styles.title}>{t('reader_text_speed')}</Text>
            <View style={styles.row}>
              {TEXT_SPEEDS.map((candidate) => (
                <Button
                  key={candidate}
                  variant={speed === candidate ? 'primary' : 'secondary'}
                  onPress={() => onSpeedChange(candidate)}
                >
                  {t(SPEED_LABEL_KEYS[candidate])}
                </Button>
              ))}
            </View>
          </>
        ) : null}
      </View>
    </ResponsiveModal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    body: { padding: space.lg, gap: space.md },
    title: { ...typography.label, color: colors.text },
    line: { ...typography.body, color: colors.text },
    row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  });
