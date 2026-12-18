import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
  type StyleProp,
  type TextInputProps,
  type TextProps,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Image } from 'expo-image';
import { type, wrap } from './typography';

export const color = {
  ink: '#122E28',
  accent: '#086454',
  muted: '#52675E',
  soft: '#E1F1E8',
  bg: '#F6F8F3',
  white: '#FFFFFF',
  line: '#DCE7DE',
  amber: '#8A500C',
  amberBg: '#FFF1D9',
  danger: '#A52B36',
  dangerBg: '#FBEAEC',
  blue: '#245B79',
  blueBg: '#E9F4FB',
};

const icons = {
  bike: require('@/assets/worker/bike.png'),
  map: require('@/assets/worker/map.png'),
  ticket: require('@/assets/worker/ticket.png'),
  user: require('@/assets/worker/user.png'),
  scan: require('@/assets/worker/scan.png'),
  search: require('@/assets/worker/search.png'),
  pin: require('@/assets/worker/pin.png'),
  target: require('@/assets/worker/target.png'),
  clock: require('@/assets/worker/clock.png'),
  check: require('@/assets/worker/check.png'),
  bolt: require('@/assets/worker/bolt.png'),
  wallet: require('@/assets/worker/wallet.png'),
  help: require('@/assets/worker/help.png'),
  lock: require('@/assets/worker/lock.png'),
};

export type IconName = keyof typeof icons | 'arrow';

export function Icon({ name, size = 22, tint = color.accent }: { name: IconName; size?: number; tint?: string }) {
  if (name === 'arrow') {
    return (
      <View pointerEvents="none" accessible={false} style={[styles.chevronSlot, { width: size, height: size }]}>
        <View style={[styles.chevron, { borderColor: tint }]} />
      </View>
    );
  }
  return <Image source={icons[name]} tintColor={tint} style={{ width: size, height: size }} contentFit="contain" />;
}

export function Copy({ style, ...props }: TextProps) {
  return <Text textBreakStrategy="highQuality" lineBreakStrategyIOS="hangul-word" {...props} style={[wrap, style]} />;
}

export function TextLine({
  children,
  kind = 'body',
}: {
  children: ReactNode;
  kind?: 'title' | 'heading' | 'body' | 'muted' | 'amount' | 'danger';
}) {
  return (
    <Copy accessibilityRole={kind === 'title' || kind === 'heading' ? 'header' : undefined} style={[styles.text, styles[kind]]}>
      {children}
    </Copy>
  );
}

export function Page({
  title,
  subtitle,
  headerRight,
  children,
  tab = false,
  footer,
}: {
  title: string;
  subtitle?: string;
  headerRight?: ReactNode;
  children?: ReactNode;
  tab?: boolean;
  footer?: ReactNode;
}) {
  return (
    <SafeAreaView style={styles.page} edges={tab ? ['top', 'left', 'right'] : ['left', 'right', 'bottom']}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <View style={styles.introRow}>
          <View style={styles.intro}>
            <TextLine kind="title">{title}</TextLine>
            {subtitle ? <TextLine kind="muted">{subtitle}</TextLine> : null}
          </View>
          {headerRight ? <View style={styles.headerRight}>{headerRight}</View> : null}
        </View>
        {children}
      </ScrollView>
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </SafeAreaView>
  );
}

export function Button({
  title,
  onPress,
  icon,
  secondary = false,
  danger = false,
  disabled = false,
  busy = false,
  compact = false,
  style,
}: {
  title: string;
  onPress: () => void;
  icon?: IconName;
  secondary?: boolean;
  danger?: boolean;
  disabled?: boolean;
  busy?: boolean;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const tint = secondary ? (danger ? color.danger : color.accent) : color.white;
  return (
    <TouchableOpacity
      activeOpacity={0.77}
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={[
        styles.button,
        compact && styles.buttonCompact,
        danger && !secondary && styles.dangerButton,
        secondary && styles.secondary,
        secondary && danger && styles.secondaryDanger,
        (disabled || busy) && styles.disabled,
        style,
      ]}>
      {busy ? <ActivityIndicator color={tint} /> : icon ? <Icon name={icon} size={compact ? 18 : 20} tint={tint} /> : null}
      <Copy
        numberOfLines={1}
        ellipsizeMode="clip"
        maxFontSizeMultiplier={1.2}
        style={[styles.buttonLabel, compact && styles.buttonLabelCompact, { color: tint }]}>
        {title}
      </Copy>
    </TouchableOpacity>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Surface({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.surface, style]}>{children}</View>;
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  return (
    <View style={styles.fieldGroup}>
      <Copy style={styles.fieldLabel}>{label}</Copy>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor="#62756C"
        selectionColor={color.accent}
        {...props}
        style={[styles.field, props.multiline && styles.multiline, props.style]}
      />
    </View>
  );
}

export function Chip({
  children,
  tone = 'green',
}: {
  children: ReactNode;
  tone?: 'green' | 'amber' | 'red' | 'blue' | 'plain';
}) {
  return (
    <View
      style={[
        styles.chip,
        tone === 'amber' && { backgroundColor: color.amberBg },
        tone === 'red' && { backgroundColor: color.dangerBg },
        tone === 'blue' && { backgroundColor: color.blueBg },
        tone === 'plain' && { backgroundColor: color.bg },
      ]}>
      <Copy
        style={[
          styles.chipText,
          tone === 'amber' && { color: color.amber },
          tone === 'red' && { color: color.danger },
          tone === 'blue' && { color: color.blue },
          tone === 'plain' && { color: color.muted },
        ]}>
        {children}
      </Copy>
    </View>
  );
}

export function InfoRow({ label, value }: { label: string; value: string }) {
  const { width, fontScale } = useWindowDimensions();
  const stacked = width < 350 || fontScale >= 1.25;
  return (
    <View style={[styles.infoRow, stacked && styles.infoStack]}>
      <Copy style={styles.infoLabel}>{label}</Copy>
      <Copy style={[styles.infoValue, stacked && styles.infoStackValue]}>{value}</Copy>
    </View>
  );
}

export function MenuRow({
  title,
  detail,
  value,
  icon,
  onPress,
  variant = 'list',
}: {
  title: string;
  detail?: string;
  value?: string;
  icon: IconName;
  onPress: () => void;
  variant?: 'card' | 'list';
}) {
  const list = variant === 'list';
  return (
    <TouchableOpacity activeOpacity={0.77} accessibilityRole="button" onPress={onPress} style={[styles.menu, list && styles.menuList]}>
      <View style={[styles.menuIcon, list && styles.menuListIcon]}>
        <Icon name={icon} size={20} tint={list ? color.muted : color.accent} />
      </View>
      <View style={styles.menuCopy}>
        <Copy style={[styles.menuTitle, list && styles.menuListTitle]}>{title}</Copy>
        {detail ? <Copy style={styles.muted}>{detail}</Copy> : null}
      </View>
      {value ? <Copy style={styles.menuValue}>{value}</Copy> : null}
      <View pointerEvents="none" accessible={false} style={styles.menuArrow}>
        <Icon name="arrow" size={16} tint={color.muted} />
      </View>
    </TouchableOpacity>
  );
}

export function Empty({ title, description }: { title: string; description: string }) {
  return (
    <Card>
      <TextLine kind="heading">{title}</TextLine>
      <TextLine kind="muted">{description}</TextLine>
    </Card>
  );
}

export function HomeButton() {
  return <Button title="홈으로 이동" onPress={() => router.dismissTo('/')} />;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.bg },
  content: { width: '100%', maxWidth: 620, alignSelf: 'center', padding: 20, paddingBottom: 28, gap: 14 },
  introRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 2 },
  intro: { flex: 1, minWidth: 0, gap: 5 },
  headerRight: { flexShrink: 0, paddingTop: 4 },
  footer: {
    width: '100%',
    maxWidth: 620,
    alignSelf: 'center',
    padding: 16,
    gap: 9,
    borderTopWidth: 1,
    borderColor: color.line,
    backgroundColor: color.bg,
  },
  text: { color: color.ink },
  title: { ...type.title },
  heading: { ...type.heading },
  body: { ...type.body },
  muted: { ...type.caption, color: color.muted },
  amount: { ...type.amount },
  danger: { ...type.label, color: color.danger },
  button: {
    minHeight: 53,
    paddingHorizontal: 18,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: color.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
  },
  buttonCompact: {
    minHeight: 44,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 10,
    gap: 6,
  },
  buttonLabel: { ...type.action, textAlign: 'center', flexShrink: 1, minWidth: 0 },
  buttonLabelCompact: { ...type.label },
  secondary: { backgroundColor: color.white, borderWidth: 1, borderColor: color.line },
  secondaryDanger: { borderColor: '#E9B8BE', backgroundColor: color.dangerBg },
  dangerButton: { backgroundColor: color.danger },
  disabled: { opacity: 0.48 },
  card: {
    paddingVertical: 12,
    gap: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: color.line,
  },
  surface: {
    backgroundColor: color.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: color.line,
    padding: 15,
    gap: 10,
  },
  fieldGroup: { gap: 6 },
  fieldLabel: { ...type.label, color: color.ink },
  field: {
    minHeight: 51,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: 13,
    backgroundColor: color.white,
    paddingHorizontal: 14,
    paddingVertical: 11,
    ...type.body,
    color: color.ink,
  },
  multiline: { minHeight: 104, textAlignVertical: 'top' },
  chip: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: color.soft,
  },
  chipText: { ...type.label, color: color.accent, fontSize: 12, lineHeight: 18 },
  infoRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10, justifyContent: 'space-between', paddingVertical: 5 },
  infoLabel: { ...type.caption, color: color.muted, fontSize: 14, lineHeight: 21, flexShrink: 1 },
  infoStack: { flexDirection: 'column', alignItems: 'flex-start', gap: 2 },
  infoStackValue: { textAlign: 'left' },
  infoValue: { ...type.label, color: color.ink, textAlign: 'right', flexShrink: 1, minWidth: 0 },
  menu: {
    backgroundColor: color.white,
    borderRadius: 17,
    borderColor: color.line,
    borderWidth: 1,
    minHeight: 58,
    padding: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  menuList: {
    minHeight: 54,
    paddingHorizontal: 0,
    paddingVertical: 10,
    gap: 10,
    borderWidth: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderRadius: 0,
    backgroundColor: 'transparent',
  },
  menuIcon: {
    width: 38,
    height: 38,
    flexShrink: 0,
    borderRadius: 13,
    backgroundColor: color.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuListIcon: { width: 26, height: 26, backgroundColor: 'transparent' },
  menuListTitle: { ...type.body },
  menuValue: { ...type.label, color: color.ink, maxWidth: '42%', flexShrink: 1, textAlign: 'right' },
  menuCopy: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, gap: 2 },
  menuArrow: { width: 22, flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
  chevronSlot: { flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
  chevron: { width: 8, height: 8, borderTopWidth: 2, borderRightWidth: 2, transform: [{ rotate: '45deg' }] },
  menuTitle: { ...type.action, color: color.ink },
});
