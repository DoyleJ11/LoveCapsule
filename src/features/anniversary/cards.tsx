import {
  type ComponentProps,
  type PropsWithChildren,
  type ReactNode,
  createContext,
  useCallback,
  useState,
  useContext,
  useRef,
  useEffect,
} from 'react';
import {
  RefreshControl,
  Pressable,
  ScrollView,
  Text,
  View,
  useColorScheme,
  useWindowDimensions,
  type TextStyle,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import FontAwesome from '@expo/vector-icons/FontAwesome';
import { Colors, Spacing, BorderRadius } from '../../constants/theme';
import { Button as AppButton } from '../../components/Button';
const palette = {
  light: {
    ...Colors.light,
    text: '#292941',
    textSecondary: '#605F59',
    link: '#A34430',
    wash: '#F9E3D5',
    sage: '#DDEDE1',
    positive: '#27614D',
    alert: '#97342B',
  },
  dark: {
    ...Colors.dark,
    textSecondary: '#C1C1D1',
    link: '#F2A890',
    wash: '#4D3439',
    sage: '#263F40',
    positive: '#A8D4BE',
    alert: '#FFB9A9',
  },
};
export function useColors() {
  return palette[useColorScheme() ?? 'light'];
}
export function useStacked() {
  const { width, fontScale } = useWindowDimensions();
  return width < 365 || fontScale > 1.18;
}
type Icon = ComponentProps<typeof FontAwesome>['name'];
export function Glyph({ name, size = 16, color }: { name: Icon; size?: number; color?: string }) {
  const c = useColors();
  return (
    <FontAwesome
      accessible={false}
      importantForAccessibility="no"
      name={name}
      size={size}
      color={color ?? c.link}
    />
  );
}
export function Card({ children }: PropsWithChildren) {
  const c = useColors();
  return <View style={[styles.card, { backgroundColor: c.surface }]}>{children}</View>;
}
export function Copy({
  children,
  muted,
  center,
  style,
}: PropsWithChildren<{
  muted?: boolean;
  center?: boolean;
  style?: TextStyle;
}>) {
  const c = useColors();
  return (
    <Text
      style={[
        muted ? styles.detail : styles.copy,
        { color: muted ? c.textSecondary : c.text },
        center && styles.center,
        style,
      ]}
    >
      {children}
    </Text>
  );
}
export function Heading({
  children,
  center,
  small,
  large,
}: PropsWithChildren<{ center?: boolean; small?: boolean; large?: boolean }>) {
  const c = useColors();
  return (
    <Text
      accessibilityRole="header"
      style={[
        small ? styles.heading : styles.title,
        large && styles.largeTitle,
        { color: c.text },
        center && styles.center,
      ]}
    >
      {children}
    </Text>
  );
}
export function Display({
  children,
  center,
  size = 32,
  accent,
}: PropsWithChildren<{ center?: boolean; size?: number; accent?: boolean }>) {
  const c = useColors();
  return (
    <Text
      style={[
        styles.serif,
        {
          fontSize: size,
          lineHeight: Math.ceil(size * 1.22),
          color: accent ? c.link : c.text,
        },
        center && styles.center,
      ]}
    >
      {children}
    </Text>
  );
}
export function Label({ children, large }: PropsWithChildren<{ large?: boolean }>) {
  const c = useColors();
  return (
    <Text style={[styles.eyebrow, large && styles.largeLabel, { color: c.link }]}>{children}</Text>
  );
}
export function Note({
  children,
  label = 'A note from Jack',
  large,
}: PropsWithChildren<{ label?: string; large?: boolean }>) {
  const c = useColors();
  return children ? (
    <View style={[styles.note, { borderLeftColor: c.primary }]}>
      <Label large={large}>{label}</Label>
      <Copy style={large ? styles.largePersonal : styles.personal}>{children}</Copy>
    </View>
  ) : null;
}
export function Status({
  children,
  good,
  icon,
  warning,
}: PropsWithChildren<{ good?: boolean; icon: Icon; warning?: boolean }>) {
  const c = useColors();
  const color = good ? c.positive : warning ? c.alert : c.textSecondary;
  return (
    <View
      accessible
      style={[
        styles.pill,
        {
          backgroundColor: good ? c.sage : warning ? c.wash : c.surfaceSecondary,
        },
      ]}
    >
      <Glyph size={14} name={icon} color={color} />
      <Text style={[styles.meta, { color }]}>{children}</Text>
    </View>
  );
}
export function Notice({
  children,
  good,
  warning,
}: PropsWithChildren<{ good?: boolean; warning?: boolean }>) {
  const c = useColors();
  return (
    <View
      accessible
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[
        styles.notice,
        {
          backgroundColor: good ? c.sage : warning ? c.wash : c.surfaceSecondary,
        },
      ]}
    >
      <Glyph
        name={good ? 'check' : warning ? 'exclamation-triangle' : 'info-circle'}
        color={good ? c.positive : warning ? c.alert : c.link}
      />
      <Copy style={styles.detail}>{children}</Copy>
    </View>
  );
}
type ButtonProps = ComponentProps<typeof AppButton> & { quiet?: boolean };
export function Button({ quiet, compact, style, ...props }: ButtonProps) {
  const c = useColors();
  return (
    <AppButton
      {...props}
      compact={compact}
      labelColor={props.variant && props.variant !== 'secondary' ? c.onAction : c.link}
      style={[compact ? styles.compact : styles.action, quiet && styles.quiet, style]}
    />
  );
}
export function Choice({
  title,
  selected = false,
  hint,
  saved,
  roomy,
  onPress,
  disabled,
}: {
  title: string;
  selected?: boolean;
  hint?: string;
  saved?: boolean;
  roomy?: boolean;
  disabled?: boolean;
  onPress?: () => void;
}) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={hint ? title + ', ' + hint : title}
      accessibilityState={{ selected, disabled }}
      disabled={!onPress || disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.choice,
        roomy && styles.quizChoice,
        {
          backgroundColor: saved ? c.sage : selected || pressed ? c.wash : c.surface,
          borderColor: saved ? c.positive : selected ? c.link : c.border,
        },
      ]}
    >
      <Glyph
        name={saved ? 'check-circle' : selected ? 'dot-circle-o' : 'circle-thin'}
        size={22}
        color={saved ? c.positive : selected ? c.link : c.textSecondary}
      />
      <Copy style={roomy ? styles.quizAnswer : styles.strong}>{title}</Copy>
    </Pressable>
  );
}
export function Row({
  title,
  subtitle,
  icon,
  art,
  good,
  onPress,
  label,
  hunt,
}: {
  hunt?: boolean;
  title: string;
  subtitle?: string;
  icon: Icon;
  art?: ReactNode;
  good?: boolean;
  onPress: () => void;
  label?: string;
}) {
  const c = useColors();
  const print = art && !hunt;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? [title, subtitle].filter(Boolean).join(', ')}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        hunt && styles.huntRow,
        {
          backgroundColor: print ? 'transparent' : c.surface,
          opacity: pressed ? 0.68 : 1,
        },
        print ? styles.printRow : null,
      ]}
    >
      {art ?? (
        <View
          style={[
            styles.circle,
            hunt && styles.huntIcon,
            { backgroundColor: good ? c.sage : c.wash },
          ]}
        >
          <Glyph name={icon} size={hunt ? 24 : 19} color={good ? c.positive : c.link} />
        </View>
      )}
      <View style={[styles.flex, hunt && styles.huntText]}>
        <Copy style={styles.strong}>{title}</Copy>
        {subtitle ? (
          <Copy muted style={styles.meta}>
            {subtitle}
          </Copy>
        ) : null}
      </View>
      <Glyph name="chevron-right" size={13} color={c.textSecondary} />
    </Pressable>
  );
}
export function Meter({ value, total }: { value: number; total: number }) {
  const c = useColors();
  return (
    <View style={styles.meter}>
      {Array.from({ length: total }, (_, i) => (
        <View
          key={i}
          style={[styles.bar, { backgroundColor: i < value ? c.primaryAction : c.border }]}
        />
      ))}
    </View>
  );
}
export function Pair({ children }: PropsWithChildren) {
  const stack = useStacked();
  return <View style={stack ? styles.group : styles.pair}>{children}</View>;
}
const PageTop = createContext<() => void>(() => {});
export function usePageTop() {
  return useContext(PageTop);
}

type Link = { title: string; icon?: Icon; onPress: () => void };
export function Page({
  children,
  title,
  left,
  right,
  refresh,
  edge,
  resetKey,
  banner,
}: PropsWithChildren<{
  title: string;
  left?: Link;
  right?: Link;
  refresh?: () => void | Promise<void>;
  edge?: boolean;
  resetKey?: string;
  banner?: ReactNode;
}>) {
  const c = useColors();
  const scroll = useRef<ScrollView>(null);
  const toTop = useCallback(() => scroll.current?.scrollTo?.({ y: 0, animated: false }), []);
  useEffect(toTop, [toTop, resetKey]);
  const [refreshing, setRefreshing] = useState(false);
  async function pull() {
    if (refreshing || !refresh) return;
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  }
  const top = useContext(SafeAreaInsetsContext)?.top ?? 0;
  const stack = useStacked();
  const link = (item?: Link) => (item ? <Button {...item} quiet compact /> : null);
  const heading = (
    <Text
      accessibilityRole="header"
      accessibilityActions={refresh ? [{ name: 'refresh', label: 'Refresh' }] : undefined}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'refresh') void pull();
      }}
      style={[styles.navigation, { color: c.text }]}
    >
      {title}
    </Text>
  );
  return (
    <View style={[styles.screen, { backgroundColor: c.background, paddingTop: top }]}>
      {stack ? heading : null}
      <View style={styles.header}>
        <View style={styles.start}>{link(left)}</View>
        {!stack ? heading : null}
        <View style={styles.end}>{link(right)}</View>
      </View>
      {banner}
      <KeyboardAwareScrollView
        alwaysBounceVertical
        refreshControl={
          refresh ? (
            <RefreshControl refreshing={refreshing} tintColor={c.link} onRefresh={pull} />
          ) : undefined
        }
        bottomOffset={108}
        extraKeyboardSpace={108}
        disableScrollOnKeyboardHide
        ref={scroll}
        style={styles.screen}
        contentContainerStyle={edge ? styles.edge : styles.content}
        automaticallyAdjustContentInsets={false}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="never"
      >
        <PageTop.Provider value={toTop}>{children}</PageTop.Provider>
      </KeyboardAwareScrollView>
    </View>
  );
}
export const styles = {
  screen: { flex: 1 },
  flex: { flex: 1 },
  edge: { flexGrow: 1 },
  content: {
    flexGrow: 1,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
    paddingBottom: 20,
    gap: 20,
  },
  header: {
    minHeight: 50,
    alignItems: 'center',
    flexDirection: 'row',
    paddingHorizontal: 4,
  },
  start: { flex: 1, alignItems: 'flex-start' },
  end: { flex: 1, alignItems: 'flex-end' },
  navigation: {
    fontSize: 17,
    fontWeight: '600',
    lineHeight: 22,
    textAlign: 'center',
    flexShrink: 1,
  },
  centered: { alignItems: 'center' },
  center: { textAlign: 'center' },
  middle: { flexGrow: 1, justifyContent: 'center', gap: 16 },
  spread: { flexGrow: 1, justifyContent: 'space-between', gap: 20 },
  card: { padding: 16, gap: 12, borderRadius: BorderRadius.lg },
  title: { fontSize: 28, lineHeight: 35, fontWeight: '700' },
  largeTitle: { fontSize: 32, lineHeight: 40 },
  largeLabel: { fontSize: 12, lineHeight: 18 },
  largePersonal: { fontSize: 18, lineHeight: 28 },
  heading: { fontSize: 22, lineHeight: 28, fontWeight: '700' },
  eyebrow: {
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '700',
    letterSpacing: 1.4,
    textTransform: 'uppercase',
    flexShrink: 1,
  },
  copy: { fontSize: 16, lineHeight: 24, flexShrink: 1 },
  detail: { fontSize: 14, lineHeight: 20, flexShrink: 1 },
  personal: { fontSize: 17, lineHeight: 26 },
  meta: { fontSize: 13, lineHeight: 18, fontWeight: '500', flexShrink: 1 },
  strong: { fontSize: 16, fontWeight: '600', lineHeight: 22 },
  serif: { fontFamily: 'Georgia', fontStyle: 'italic' },
  note: { paddingLeft: 14, borderLeftWidth: 3, gap: 6 },
  nav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  group: { gap: 8 },
  question: { paddingVertical: 8, gap: 8 },
  pair: { flexDirection: 'row', gap: 10 },
  half: { flexGrow: 1, flexBasis: 0 },
  circle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pill: {
    borderRadius: 9999,
    paddingVertical: 7,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    justifyContent: 'center',
    minWidth: 110,
    maxWidth: '100%',
  },
  row: {
    minHeight: 62,
    padding: 12,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  huntRow: { minHeight: 100, padding: 16, gap: 14 },
  huntIcon: { width: 54, height: 54, borderRadius: 27 },
  huntText: { gap: 4 },
  huntThumbnail: {
    width: 60,
    height: 60,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  printRow: { padding: 0, minHeight: 72 },
  notice: {
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
  },
  action: { minHeight: 52, paddingHorizontal: 10, borderRadius: 12 },
  compact: { minHeight: 44, paddingHorizontal: 7 },
  quiet: { backgroundColor: 'transparent', borderWidth: 0 },
  choice: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
  },
  quizBody: { flexGrow: 1, justifyContent: 'space-evenly', gap: 24 },
  quizOptions: { gap: 16 },
  quizChoice: { minHeight: 76, padding: 18, gap: 14 },
  quizAnswer: { fontSize: 18, fontWeight: '600', lineHeight: 25 },
  quizNote: { minHeight: 82 },
  meter: { flexDirection: 'row', gap: 5 },
  bar: { flex: 1, height: 6, borderRadius: 4 },
  frame: { width: '100%', borderRadius: 16 },
  story: { gap: 12, flexGrow: 1 },
  rinkTitle: { marginBottom: 8 },
  rinkNote: { paddingTop: 14 },
  photoStep: { flexGrow: 1, justifyContent: 'center', gap: 18 },
  dinnerCaption: { flexDirection: 'row', alignItems: 'center' },
  dinnerAction: { minWidth: '25%' },
  dinnerCaptionText: { flex: 1, marginRight: '25%' },
  dinnerEdit: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6 },
  dinnerEditText: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
  bottom: { marginTop: 'auto', gap: 12 },
  editLink: { alignSelf: 'flex-start', paddingHorizontal: 0 },
  printPhoto: { borderRadius: 3 },
  empty: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    borderWidth: 1,
    gap: 8,
  },
  arrivalTitle: { marginTop: 24 },
  arrivalText: { flexGrow: 1, justifyContent: 'flex-end', gap: 14, paddingBottom: 10 },
  pier: { width: '100%', aspectRatio: 1.34, marginTop: 6 },
  pierImage: { width: '100%', height: '100%', borderRadius: 16 },
  photo: { width: '100%', aspectRatio: 4 / 3, borderRadius: 16 },
  loading: { justifyContent: 'center' },
  inverse: { color: 'white' },
  video: {
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#10101C',
  },
  input: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    fontSize: 16,
    minHeight: 52,
  },
} as const;
