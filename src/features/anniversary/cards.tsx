import { type PropsWithChildren } from 'react';
import { Text, useColorScheme, View } from 'react-native';
import { Colors, Spacing, FontSize, BorderRadius } from '../../constants/theme';

export function useColors() {
  return Colors[useColorScheme() ?? 'light'];
}
export function Card({ children }: PropsWithChildren) {
  const colors = useColors();
  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      {children}
    </View>
  );
}
export function Heading({ children }: PropsWithChildren) {
  const colors = useColors();
  return (
    <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>
      {children}
    </Text>
  );
}
export function Copy({ children, muted = false }: PropsWithChildren<{ muted?: boolean }>) {
  const colors = useColors();
  return (
    <Text style={[styles.copy, { color: muted ? colors.textSecondary : colors.text }]}>
      {children}
    </Text>
  );
}
export const styles = {
  screen: { flex: 1 },
  content: { padding: Spacing.md, gap: Spacing.md, paddingBottom: Spacing.xl },
  card: { padding: Spacing.md, gap: Spacing.sm, borderWidth: 1, borderRadius: BorderRadius.lg },
  heading: { fontSize: FontSize.xl, fontWeight: '700' },
  copy: { fontSize: FontSize.md, lineHeight: 24 },
  eyebrow: { fontSize: FontSize.xs, letterSpacing: 1.4, fontWeight: '700' },
  nav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  group: { gap: Spacing.sm },
  question: { paddingVertical: Spacing.sm, gap: Spacing.sm },
  photo: { width: '100%', aspectRatio: 4 / 3, borderRadius: BorderRadius.md },
  video: { width: '100%', aspectRatio: 16 / 9 },
  input: {
    padding: Spacing.sm,
    borderRadius: BorderRadius.sm,
    borderWidth: 1,
    fontSize: FontSize.md,
    minHeight: 44,
  },
} as const;
