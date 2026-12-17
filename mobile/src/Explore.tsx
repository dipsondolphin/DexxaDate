import React, { useState } from 'react';
import { Dimensions, Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useReducedMotion } from 'react-native-reanimated';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootRoutes } from './navigation';
import { useSession } from './session';
import { MemberExplore } from './MemberExplore';
import { Button, Card, colors, Intro, Pill, Row, s, Screen } from './ui';
const photo = (id: string) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=800&q=80`;
export const samples = [
  { name: 'David', age: 31, city: 'Lagos', job: 'Architect', image: photo('photo-1500648767791-00dcc994a43e'), intention: 'Long-term relationship', about: 'Building beautiful spaces. Looking for someone to share quiet moments, big adventures, and very good coffee.', values: ['Kindness', 'Family', 'Curiosity'], interests: ['Architecture', 'Slow Sundays', 'Travel'], education: 'Master’s degree · Architecture', pets: 'A dog person', food: 'Mediterranean food, home cooking', sports: 'Swimming and weekend walks' },
  { name: 'Daniel', age: 29, city: 'London', job: 'Product designer', image: photo('photo-1506794778202-cad84cf45f1d'), intention: 'Marriage-minded', about: 'A curious mind and a full playlist. Happiest exploring a new city or cooking for people I love.', values: ['Kindness', 'Creativity', 'Family'], interests: ['Art & design', 'Coffee', 'Music'], education: 'Bachelor’s degree · Design', pets: 'Cat person', food: 'Vegetarian, Italian', sports: 'Cycling and tennis' },
];
export function Explore() {
  const reduced = useReducedMotion();
  const { session } = useSession();
  const nav = useNavigation<NativeStackNavigationProp<RootRoutes>>(), [index, setIndex] = useState(0), p = samples[index];
  if (session) return <MemberExplore />;
  return <Screen><View style={e.brand}><View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Ionicons name="heart-outline" color={colors.rose} size={26} /><Text style={e.wordmark}>solace<Text style={{ color: colors.rose }}>.</Text></Text></View><Pill icon="sparkles-outline">Native preview</Pill></View>
    <Intro eyebrow="A LITTLE MORE MEANINGFUL" title={'Find your kind\nof connection.'} subtitle="Women lead. Thoughtful beginnings. Room for something real." />
    <Pressable accessibilityRole="button" accessibilityLabel={`View sample profile for ${p.name}`} onPress={() => nav.navigate('SampleProfile', { index })} style={e.profile}>
      <Image source={{ uri: p.image }} contentFit="cover" transition={reduced ? 0 : 180} cachePolicy="memory-disk" style={StyleSheet.absoluteFill} accessibilityLabel={`Sample portrait for fictional profile ${p.name}`} />
      <LinearGradient colors={['rgba(16,13,23,0.06)', 'rgba(16,13,23,0.1)', '#100D17']} locations={[0, 0.35, 1]} style={StyleSheet.absoluteFill} />
      <View style={e.badge}><Pill>Sample profile · Not a member</Pill></View><View style={e.profileCopy}><Text style={e.name}>{p.name}, {p.age}</Text><Text style={e.location}>{p.job}  ·  {p.city}</Text><View style={s.wrap}><Pill icon="heart-outline">{p.intention}</Pill></View><Text style={e.tap}>A little more about {p.name} <Ionicons name="arrow-up-right-box-outline" size={13} /></Text></View>
    </Pressable>
    <View style={{ flexDirection: 'row', gap: 12 }}><View style={{ flex: 1 }}><Button title="Next preview" secondary icon="arrow-forward" onPress={() => setIndex((index + 1) % samples.length)} /></View><View style={{ flex: 1.2 }}><Button title={session ? 'Your profile' : 'Join Solace'} icon="heart-outline" onPress={() => session ? nav.navigate('EditProfile') : nav.navigate('Auth', { register: true })} /></View></View>
    <Card><Row icon="rose-outline" title="The first move is yours." detail="Women choose who to connect with and begin the conversation after mutual consent." /><View style={s.divider} /><Text style={s.note}>Preview collection with fictional details and stock photography. Member discovery requires identity verification; the identity provider is not connected yet. AI is inactive.</Text></Card>
  </Screen>;
}
export function SampleProfile({ route }: NativeStackScreenProps<RootRoutes, 'SampleProfile'>) {
  const reduced = useReducedMotion();
  const p = samples[route.params.index] || samples[0];
  return <Screen><Image source={{ uri: p.image }} contentFit="cover" style={{ height: 360, borderRadius: 26 }} transition={reduced ? 0 : 180} /><Pill>Fictional sample · No verification claim</Pill><Intro eyebrow="A MORE THOUGHTFUL INTRODUCTION" title={`${p.name}, ${p.age}`} subtitle={`${p.job} · ${p.city}`} /><Card><Text style={s.heading}>A little about me</Text><Text style={s.body}>{p.about}</Text><View style={s.wrap}>{p.values.map(v => <Pill key={v}>{v}</Pill>)}</View></Card><Card><Row icon="heart-outline" title="Here for" detail={p.intention} /><Row icon="school-outline" title="Education & career" detail={`${p.education}\n${p.job}`} /><Row icon="paw-outline" title="Pets" detail={p.pets} /><Row icon="restaurant-outline" title="Food & everyday life" detail={p.food} /><Row icon="bicycle-outline" title="Sports & movement" detail={p.sports} /><Text style={s.note}>Sample details are illustrative. Real members control which optional information they share. Race, body type, health information and allergies are optional.</Text></Card></Screen>;
}
const e = StyleSheet.create({ brand: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6 }, wordmark: { color: colors.text, fontFamily: 'serif', fontSize: 31, letterSpacing: -1 }, profile: { height: Math.min(490, Dimensions.get('window').height * 0.54), minHeight: 330, borderRadius: 29, overflow: 'hidden', borderWidth: 1, borderColor: colors.border, boxShadow: '0px 12px 28px rgba(0,0,0,0.3)' }, badge: { position: 'absolute', top: 17, left: 17 }, profileCopy: { position: 'absolute', bottom: 23, left: 23, right: 20, gap: 10 }, name: { color: colors.text, fontFamily: 'serif', fontSize: 35 }, location: { color: '#E7DBE3', fontSize: 13 }, tap: { color: colors.muted, fontSize: 12, marginTop: 4 } });
