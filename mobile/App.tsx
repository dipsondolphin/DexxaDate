import {NativeVerificationScreen} from './src/TrustAndPurchases';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { NavigationContainer, DarkTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useReducedMotion } from 'react-native-reanimated';
import { SessionProvider, useSession } from './src/session';
import { Account, AuthScreen, EditProfile, Security } from './src/Account';
import { Explore, SampleProfile } from './src/Explore';
import { Conversation, Inbox } from './src/Messages';
import { Places, VenueScreen } from './src/Places';
import { Connections, JourneyScreen, ConnectionProfileScreen } from './src/Connections';
import { DiscoverySettings } from './src/MemberExplore';
import { RewardsScreen, NotificationsScreen, MembershipScreen, SupportScreen } from './src/AccountFeatures';
import { RootRoutes } from './src/navigation';
import { Button, colors, s } from './src/ui';
const Stack = createNativeStackNavigator<RootRoutes>(), Tabs = createBottomTabNavigator();
function HomeTabs() {
  return <SafeAreaView edges={['top', 'left', 'right']} style={s.screen}><Tabs.Navigator screenOptions={({ route }) => ({ headerShown: false, tabBarHideOnKeyboard: true,
    tabBarActiveTintColor: colors.rose, tabBarInactiveTintColor: colors.muted, tabBarAccessibilityLabel: route.name, tabBarStyle: { backgroundColor: '#19141F', borderTopColor: colors.border }, tabBarLabelStyle: { fontSize: 10, fontWeight: '600' },
    tabBarIcon: ({ color, size }) => <Ionicons name={route.name === 'Discover' ? 'compass-outline' : route.name === 'Messages' ? 'chatbubble-ellipses-outline' : route.name === 'Places' ? 'location-outline' : 'person-circle-outline'} color={color} size={size} />,
  })}><Tabs.Screen name="Discover" component={Explore} /><Tabs.Screen name="Messages" component={Inbox} /><Tabs.Screen name="Places" component={Places} /><Tabs.Screen name="You" component={Account} /></Tabs.Navigator></SafeAreaView>;
}
function Shell() {
  const reduced = useReducedMotion();
  const { session, locked, inactive, notice, unlock, signOut } = useSession();
  return <View style={s.screen}><View style={s.screen} importantForAccessibility={inactive || locked ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={inactive || locked}><NavigationContainer theme={{ ...DarkTheme, colors: { ...DarkTheme.colors, background: colors.bg, card: colors.bg, primary: colors.rose, text: colors.text, border: colors.border } }}>
    <Stack.Navigator screenOptions={{ headerStyle: { backgroundColor: colors.bg }, headerTintColor: colors.text, headerTitleStyle: { fontSize: 15 }, contentStyle: { backgroundColor: colors.bg }, animation: reduced ? 'none' : 'slide_from_right' }}>
      <Stack.Screen navigationKey={session?.token || 'signed-out'} name="Home" component={HomeTabs} options={{ headerShown: false }} />
      {!session && <Stack.Screen name="Auth" component={AuthScreen} options={{ title: 'Your account' }} />}
      {session && <><Stack.Screen name="Verification" component={NativeVerificationScreen} options={{title:"Your trust journey"}}/><Stack.Screen name="EditProfile" component={EditProfile} options={{ title: 'Your story' }} /><Stack.Screen name="Security" component={Security} options={{ title: 'Account security' }} /><Stack.Screen name="Conversation" component={Conversation} options={({ route }) => ({ title: route.params.name })} /><Stack.Screen name="ConnectionProfile" component={ConnectionProfileScreen} options={{title:'Shared member profile'}}/><Stack.Screen name="Connections" component={Connections} options={{title:'Your connections'}}/><Stack.Screen name="Journey" component={JourneyScreen} options={{title:'Our connection journey'}}/><Stack.Screen name="DiscoverySettings" component={DiscoverySettings} options={{title:'Discovery privacy'}}/><Stack.Screen name="Rewards" component={RewardsScreen} options={{title:'Invite & earn'}}/><Stack.Screen name="Notifications" component={NotificationsScreen} options={{title:'Your updates'}}/><Stack.Screen name="Membership" component={MembershipScreen} options={{title:'Solace membership'}}/><Stack.Screen name="Support" component={SupportScreen} options={{title:'Your support space'}}/></>}
      <Stack.Screen name="SampleProfile" component={SampleProfile} options={{ title: 'Preview profile' }} /><Stack.Screen name="Venue" component={VenueScreen} options={{ title: 'Solace Places' }} />
    </Stack.Navigator></NavigationContainer></View><StatusBar style="light" />
    {(inactive || locked) && <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg, justifyContent: 'center', padding: 32, gap: 20, zIndex: 100 }]} accessibilityViewIsModal><Ionicons name="heart-outline" size={44} color={colors.rose} /><Text style={s.title}>{'A little space,\njust for you.'}</Text>{!inactive && <><Text style={s.subtitle}>Unlock to return to your private account.</Text>{notice && <Text style={s.note}>{notice}</Text>}<Button title="Unlock Solace" icon="finger-print" onPress={() => { void unlock(); }} /><Button title="Sign out" secondary onPress={() => { void signOut(); }} /></>}</View>}
  </View>;
}
export default function App() { return <SafeAreaProvider><SessionProvider><Shell /></SessionProvider></SafeAreaProvider>; }
