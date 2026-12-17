import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, TextInputProps, View, ViewStyle } from 'react-native';
import Animated, { FadeInDown, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { useIsFocused } from '@react-navigation/native';
import { usePreventScreenCapture } from 'expo-screen-capture';
export const colors = { bg: '#100D17', panel: '#1D1827', raised: '#2A2235', border: '#3B3045', text: '#F7F0F2', muted: '#ADA3B5', rose: '#E4B0BF', gold: '#D7BB8A', green: '#B1CCBD', danger: '#F2ACB7' };
export const errorText = (e: unknown) => e instanceof Error ? e.message : 'Something went wrong. Please try again.';
export function PrivateScreen() { const focused = useIsFocused(); return focused ? <CaptureGuard /> : null; }
function CaptureGuard() { const key = React.useId(); usePreventScreenCapture(`solace-private-${key}`); return null; }
export function Screen({ children, scroll = true }: { children: React.ReactNode; scroll?: boolean }) {
  return <View style={s.screen}>{scroll ? <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>{children}</ScrollView> : children}</View>;
}
export function Intro({ eyebrow, title, subtitle }: { eyebrow: string; title: string; subtitle?: string }) {
  const reduced = useReducedMotion();
  return <Animated.View entering={reduced ? undefined : FadeInDown.duration(350)} style={s.intro}><Text style={s.eyebrow}>{eyebrow}</Text><Text style={s.title}>{title}</Text>{subtitle && <Text style={s.subtitle}>{subtitle}</Text>}</Animated.View>;
}
export function Card({ children, style }: { children: React.ReactNode; style?: ViewStyle }) { return <View style={[s.card, style]}>{children}</View>; }
export function Pill({ children, icon }: { children: React.ReactNode; icon?: React.ComponentProps<typeof Ionicons>['name'] }) { return <View style={s.pill}>{icon && <Ionicons name={icon} size={13} color={colors.rose} />}<Text style={s.pillText}>{children}</Text></View>; }
export function Button({ title, onPress, secondary, disabled, busy, icon, danger }: { title: string; onPress: () => void; secondary?: boolean; disabled?: boolean; busy?: boolean; icon?: React.ComponentProps<typeof Ionicons>['name']; danger?: boolean }) {
  const scale = useSharedValue(1), reduced = useReducedMotion(), animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return <Animated.View style={[animated, { opacity: disabled || busy ? 0.5 : 1 }]}><Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: disabled || busy, busy }} disabled={disabled || busy}
    onPressIn={() => { if (!reduced) scale.value = withSpring(0.975, { damping: 20, stiffness: 300 }); }} onPressOut={() => { scale.value = withSpring(1, { damping: 20, stiffness: 300 }); }}
    onPress={() => { void Haptics.selectionAsync().catch(() => {}); onPress(); }} style={s.buttonOuter}>
    <LinearGradient colors={secondary ? [colors.panel, colors.panel] : ['#E7B8C6', '#CFA0B6']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[s.button, secondary && s.buttonSecondary]}>
      {busy ? <ActivityIndicator color={secondary ? colors.rose : colors.bg} /> : icon && <Ionicons name={icon} size={19} color={secondary ? (danger ? colors.danger : colors.rose) : colors.bg} />}
      <Text style={[s.buttonText, secondary && { color: danger ? colors.danger : colors.text }]}>{title}</Text>
    </LinearGradient></Pressable></Animated.View>;
}
export function Field({ label, ...props }: TextInputProps & { label: string }) { return <View style={s.field}><Text style={s.label}>{label}</Text><TextInput accessibilityLabel={label} placeholderTextColor="#8D819A" selectionColor={colors.rose} {...props} style={[s.input, props.multiline && { minHeight: 100, textAlignVertical: 'top' }, props.style]} /></View>; }
export function Notice({ text, error }: { text: string; error?: boolean }) { return text ? <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={[s.notice, error && { borderColor: '#6E394F' }]}><Ionicons name={error ? 'alert-circle-outline' : 'information-circle-outline'} color={error ? colors.danger : colors.rose} size={18} /><Text style={[s.note, { flex: 1, color: error ? colors.danger : colors.muted }]}>{text}</Text></View> : null; }
export function Row({ title, detail, icon, onPress }: { title: string; detail: string; icon: React.ComponentProps<typeof Ionicons>['name']; onPress?: () => void }) {
  const content = <><View style={s.rowIcon}><Ionicons name={icon} size={22} color={colors.rose} /></View><View style={{ flex: 1 }}><Text style={s.heading}>{title}</Text><Text style={s.note}>{detail}</Text></View>{onPress && <Ionicons name="chevron-forward" size={19} color={colors.muted} />}</>;
  return onPress ? <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress} style={s.row}>{content}</Pressable> : <View style={s.row}>{content}</View>;
}
export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg }, content: { padding: 22, paddingBottom: 36, gap: 18 },
  intro: { gap: 10, paddingTop: 8, paddingBottom: 6 }, eyebrow: { color: colors.rose, fontSize: 10, fontWeight: '700', letterSpacing: 2.6 },
  title: { color: colors.text, fontFamily: 'serif', fontSize: 35, lineHeight: 44 }, subtitle: { color: colors.muted, fontSize: 14, lineHeight: 23 },
  card: { backgroundColor: colors.panel, padding: 20, borderRadius: 24, borderWidth: 1, borderColor: colors.border, gap: 14, boxShadow: '0px 8px 24px rgba(0,0,0,0.15)' },
  heading: { color: colors.text, fontSize: 16, fontWeight: '600', lineHeight: 24 }, body: { color: colors.text, fontSize: 14, lineHeight: 23 }, note: { color: colors.muted, fontSize: 12, lineHeight: 19 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', paddingHorizontal: 11, paddingVertical: 7, borderRadius: 20, backgroundColor: '#342737', borderWidth: 1, borderColor: '#554052' }, pillText: { fontSize: 11, color: colors.rose },
  buttonOuter: { borderRadius: 18, overflow: 'hidden' }, button: { minHeight: 52, padding: 14, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 9, borderRadius: 18 }, buttonSecondary: { borderWidth: 1, borderColor: colors.border }, buttonText: { fontSize: 14, fontWeight: '700', color: colors.bg },
  field: { gap: 8 }, label: { color: colors.text, fontSize: 13, fontWeight: '500' }, input: { backgroundColor: '#15111E', color: colors.text, borderWidth: 1, borderColor: colors.border, borderRadius: 14, minHeight: 52, paddingHorizontal: 15, paddingVertical: 13, fontSize: 14 },
  notice: { flexDirection: 'row', gap: 9, alignItems: 'flex-start', borderColor: colors.border, borderWidth: 1, borderRadius: 14, padding: 13, backgroundColor: colors.panel },
  row: { flexDirection: 'row', gap: 13, alignItems: 'center', paddingVertical: 14, minHeight: 68 }, rowIcon: { height: 44, width: 44, borderRadius: 15, backgroundColor: colors.raised, alignItems: 'center', justifyContent: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, divider: { height: 1, backgroundColor: colors.border },
});
