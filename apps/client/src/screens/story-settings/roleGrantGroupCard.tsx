import { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@/src/theme';
import { getEntityTypeBadge } from '@/src/utils/entity/entityTypeBadge';
import type { RoleEditorGroup } from './storyRoleGrants';

/** The header glyph of each group card, in the Story Analysis count screen's manner. */
const GROUP_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  structure: 'layers-outline',
  content: 'earth-outline',
  flow_time: 'time-outline',
  media: 'images-outline',
  system: 'settings-outline',
  collaboration: 'people-outline',
};

/**
 * One bordered card per editor group - the form and the detail screen share this exact chrome
 * (tinted header circle + title, badge rows) so a role reads the same way in both; only the
 * control at the row's right differs (live switch in the form, disabled switch in the detail).
 */
export function RoleGrantGroupCard({
  group,
  children,
}: {
  group: RoleEditorGroup;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        card: {
          backgroundColor: colors.card,
          borderColor: colors.border,
          borderWidth: 1,
          borderRadius: 8,
          padding: 15,
          marginBottom: 14,
        },
        headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 6 },
        headerIcon: {
          width: 32,
          height: 32,
          borderRadius: 16,
          backgroundColor: colors.primaryContainer,
          alignItems: 'center',
          justifyContent: 'center',
        },
        headerTitle: { flex: 1, fontSize: 16, fontWeight: '700', color: colors.text },
      }),
    [colors],
  );

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.headerIcon}>
          <Ionicons
            name={GROUP_ICONS[group.id] ?? 'folder-outline'}
            size={16}
            color={colors.onPrimaryContainer}
          />
        </View>
        <Text style={styles.headerTitle} testID={`story-role-category-${group.id}`}>
          {t(group.labelKey)}
        </Text>
      </View>
      {children}
    </View>
  );
}

/**
 * One entity row inside a group card: the type's own badge, its name (and optional tag/note
 * lines), and the caller's control at the right. The last row drops its bottom padding so the
 * card's own padding closes the group symmetrically.
 */
export function RoleGrantEntityRow({
  entityType,
  label,
  tagLabel,
  note,
  right,
  isLast,
}: {
  entityType: string;
  /** The name line: plain text, or a custom node (the form's name-plus-tag line). */
  label: ReactNode;
  /** A small pill after the name, in the Settings manner - branching-only, experimental. */
  tagLabel?: string;
  note?: ReactNode;
  right: ReactNode;
  isLast: boolean;
}) {
  const { colors } = useTheme();
  const badge = getEntityTypeBadge(entityType, colors.secondary);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
        rowDivider: {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
        },
        rowLast: { paddingBottom: 0 },
        badge: {
          width: 28,
          height: 28,
          borderRadius: 14,
          alignItems: 'center',
          justifyContent: 'center',
        },
        rowBody: { flexGrow: 1, flexShrink: 1 },
        rowLabel: { fontSize: 14, color: colors.text },
        labelLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
        tag: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
        tagText: {
          fontSize: 11,
          fontWeight: '700',
          letterSpacing: 0.4,
          textTransform: 'uppercase',
        },
      }),
    [colors],
  );

  return (
    <View style={[styles.row, isLast ? styles.rowLast : styles.rowDivider]}>
      <View
        style={[styles.badge, { backgroundColor: `${badge.color}22` }]}
        testID={`story-role-badge-${entityType}`}
      >
        <Ionicons name={badge.icon} size={16} color={badge.color} />
      </View>
      <View style={styles.rowBody}>
        {typeof label === 'string' ? (
          <View style={styles.labelLine}>
            <Text style={styles.rowLabel}>{label}</Text>
            {tagLabel && (
              <View
                style={[styles.tag, { backgroundColor: colors.primaryContainer }]}
                testID={`story-role-tag-${entityType}`}
              >
                <Text style={[styles.tagText, { color: colors.onPrimaryContainer }]}>
                  {tagLabel}
                </Text>
              </View>
            )}
          </View>
        ) : (
          label
        )}
        {note}
      </View>
      {right}
    </View>
  );
}
