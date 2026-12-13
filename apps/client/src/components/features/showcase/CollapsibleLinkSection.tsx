import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { type ThemeColors, useTheme } from '@/src/theme';

interface CollapsibleLinkSectionProps {
  title: string;
  children: React.ReactNode;
}

/**
 * The paste-a-link field behind a header, closed by default: a home's servers take the screen, and the
 * field the person uses only now and then stays one tap away. The content mounts only while open - what
 * was typed lives in the caller's state, so closing and reopening loses nothing but focus.
 */
const CollapsibleLinkSection: React.FC<CollapsibleLinkSectionProps> = ({ title, children }) => {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [expanded, setExpanded] = useState(false);

  return (
    <View style={styles.container}>
      <TouchableOpacity
        onPress={() => setExpanded((value) => !value)}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        style={styles.header}
        testID="collapsible-link-section-header"
      >
        <Text style={styles.title}>{title}</Text>
        <Ionicons
          name={expanded ? 'chevron-up' : 'chevron-down'}
          size={20}
          color={colors.textSecondary}
        />
      </TouchableOpacity>
      {expanded ? <View style={styles.content}>{children}</View> : null}
    </View>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: {
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 8,
      backgroundColor: colors.card,
      marginBottom: 10,
      overflow: 'hidden',
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: 15,
    },
    title: { fontSize: 16, fontWeight: '600', color: colors.text },
    content: { paddingHorizontal: 15, paddingBottom: 15 },
  });

export default CollapsibleLinkSection;
