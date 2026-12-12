import React from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { POST_REACTION_SYMBOLS, POST_REACTIONS } from '@keres/shared';
import type { NewsPostReactionSummary, PostReaction } from '@keres/shared';
import { useTheme } from '@/src/theme';

interface ReactionBarProps {
  summary: NewsPostReactionSummary;
  /** Whether this viewer may react (a signed-in account on a registered server). */
  canReact: boolean;
  onReact?: (reaction: PostReaction) => void;
}

/**
 * The reactions of one post: every value of the fixed enum with its count. The drawing comes from
 * the shared symbol map, never from the stored value. Without a session the counts are read-only;
 * with one, tapping toggles or replaces - the caller owns the fresh aggregate.
 */
const ReactionBar: React.FC<ReactionBarProps> = ({ summary, canReact, onReact }) => {
  const { colors } = useTheme();
  const { t } = useTranslation();

  return (
    <View style={styles.bar} accessibilityRole="toolbar" accessibilityLabel={t('news_reactions')}>
      {POST_REACTIONS.map((reaction) => {
        const count = summary.counts[reaction];
        const mine = summary.mine === reaction;
        const symbol = POST_REACTION_SYMBOLS[reaction];
        const label = t(`news_reaction_${reaction}`);
        if (!canReact) {
          return count > 0 ? (
            <View
              key={reaction}
              style={[styles.chip, { borderColor: colors.border }]}
              accessibilityLabel={`${label}: ${count}`}
            >
              <Text style={[styles.chipText, { color: colors.textSecondary }]}>
                {symbol} {count}
              </Text>
            </View>
          ) : null;
        }
        return (
          <Pressable
            key={reaction}
            testID={`news-reaction-${reaction}`}
            accessibilityRole="button"
            accessibilityState={{ selected: mine }}
            accessibilityLabel={label}
            onPress={() => onReact?.(reaction)}
            style={({ pressed }) => [
              styles.chip,
              { borderColor: mine ? colors.primary : colors.border },
              mine && { backgroundColor: colors.primary },
              pressed && styles.pressed,
            ]}
          >
            <Text
              style={[styles.chipText, { color: mine ? colors.onPrimary : colors.textSecondary }]}
            >
              {symbol} {count}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  chipText: { fontSize: 13, fontVariant: ['tabular-nums'] },
  pressed: { opacity: 0.7 },
});

export default ReactionBar;
