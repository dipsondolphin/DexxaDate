import React, { useCallback, useRef, useState } from 'react';
import { Alert, AppState, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp, NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Crypto from 'expo-crypto';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, History, Message, Thread } from './api';
import { RootRoutes } from './navigation';
import { useSession } from './session';
import { Button, Card, colors, errorText, Field, Intro, Notice, PrivateScreen, s, Screen } from './ui';
const views = {inbox:'Inbox', unread:'Unread', favorites:'Favorites', archived:'Archived'} as const;
type InboxView = keyof typeof views;
export function Inbox() {
  const { session, request, locked, inactive } = useSession(), nav = useNavigation<NativeStackNavigationProp<RootRoutes>>();
  const [threads, setThreads] = useState<Thread[]>([]), [error, setError] = useState(''), [loading, setLoading] = useState(false), [revision, setRevision] = useState(0);
  const [view,setView]=useState<InboxView>('inbox'),[nextCursor,setNextCursor]=useState<string|null>(null);
  const [mutating,setMutating]=useState(false);
  const [older,setOlder]=useState<Thread[]>([]);
  const epoch=useRef(0);
  const loadedOlder=useRef(false);
  useFocusEffect(useCallback(() => {
    if (!session || locked || inactive) return;
    let active = true, flight = false;
    const key=++epoch.current;
    setThreads([]);setOlder([]);setNextCursor(null);
    const controller = new AbortController();
    async function refresh() {
      if (!active || flight || AppState.currentState !== 'active') return;
      flight = true; setLoading(true);
      try { const value = await request<{ items: Thread[]; nextCursor:string|null }>('relationships/conversations?order=activity&filter='+view, { signal: controller.signal }); if (active&&key===epoch.current) { setThreads(value.items); setOlder([]); loadedOlder.current=false;setNextCursor(value.nextCursor); setError(''); } }
      catch (e) { if (active) setError(errorText(e)); } finally { flight = false; if (active) setLoading(false); }
    }
    void refresh(); const timer = setInterval(()=>{if(!loadedOlder.current)void refresh();}, 10000);
    return () => { active = false; epoch.current++; loadedOlder.current=false; clearInterval(timer); controller.abort(); };
  }, [session, request, locked, inactive, revision,view]));
  async function more(){
    if(!nextCursor||loading||mutating)return;
    const key=epoch.current;setMutating(true);
    try{
      const page=await request<{items:Thread[];nextCursor:string|null}>(
        'relationships/conversations?order=activity&filter='+view+'&before='+encodeURIComponent(nextCursor));
      if(key===epoch.current){loadedOlder.current=true;setOlder(old=>[...new Map([...old,...page.items].map(item=>[item.id,item])).values()]);setNextCursor(page.nextCursor);}
    }catch(cause){if(key===epoch.current)setError(errorText(cause));}
    finally{setMutating(false);}
  }
  async function organize(thread:Thread,field:'favorite'|'archived'){
    if(mutating||!thread.organization)return;
    const current=thread.organization,key=epoch.current;
    setMutating(true);setError('');
    try{
      await request('relationships/connections/'+encodeURIComponent(thread.id)+'/organization',{
        method:'PUT',body:{...current,[field]:!current[field]},
      });
      if(key===epoch.current)setRevision(value=>value+1);
    }catch(cause){if(key===epoch.current)setError(errorText(cause));}
    finally{setMutating(false);}
  }
  if (!session) return <Screen><Intro eyebrow="A HELLO WITH INTENTION" title="Room for a real conversation." subtitle="Women begin the conversation after mutual consent. Sign in to see your account inbox." /><Card><Text style={s.heading}>A thoughtful beginning.</Text><Text style={s.body}>No unsolicited first messages. No sample chats mixed into your private inbox.</Text></Card><Button title="Sign in to Messages" onPress={() => nav.navigate('Auth')} /></Screen>;
  const headIds=new Set(threads.map(item=>item.id));
  return <View style={s.screen}><PrivateScreen /><FlatList data={[...threads,...older.filter(item=>!headIds.has(item.id))]} keyExtractor={item => item.id} contentContainerStyle={s.content} refreshing={loading} onRefresh={() => setRevision(revision + 1)}
    ListFooterComponent={nextCursor ? <Button title="Load older conversations" secondary busy={mutating} onPress={()=>void more()}/> : undefined}
    ListHeaderComponent={<View style={{ gap: 16, paddingBottom: 12 }}><Intro eyebrow="GOOD CONVERSATIONS TAKE TWO" title="Your conversations." subtitle="A little curiosity. A thoughtful hello." /><Notice text={error} error /><View style={s.wrap}>{(Object.keys(views) as InboxView[]).map(option=><Pressable key={option} accessibilityRole="button" accessibilityState={{selected:option===view}} onPress={()=>setView(option)} style={[m.tab,option===view&&m.activeTab]}><Text style={s.body}>{views[option]}</Text></Pressable>)}</View></View>}
    ListEmptyComponent={<Card><Text style={s.heading}>Your next chapter has room to grow.</Text><Text style={s.note}>Accepted account connections will appear here. Identity verification is required before new member connections.</Text></Card>}
    renderItem={({ item }) => <View><Pressable accessibilityRole="button" accessibilityLabel={`Open conversation with ${item.memberName}${item.unread ? `, ${item.unread} unread` : ''}`} onPress={() => nav.navigate('Conversation', { id: item.id, name: item.memberName })} style={m.person}><View style={m.avatar}><Text style={m.initial}>{item.memberName.charAt(0)}</Text></View><View style={{ flex: 1, gap: 6 }}><Text style={s.heading}>{item.memberName}</Text><Text numberOfLines={2} style={s.note}>{item.lastMessage?.body || (item.available ? 'Room for your first hello.' : `Connection ${item.status}`)}</Text></View>{item.unread > 0 && <View style={m.count}><Text style={{ color: colors.bg, fontWeight: '700', fontSize: 11 }}>{item.unread > 99 ? '99+' : item.unread}</Text></View>}</Pressable>{item.available&&item.organization&&<View style={s.wrap}>
      <Pressable accessibilityRole="button" disabled={mutating} onPress={()=>void organize(item,'favorite')} style={m.tab}><Text style={s.note}>{item.organization.favorite?'Remove favorite':'Favorite'}</Text></Pressable>
      <Pressable accessibilityRole="button" disabled={mutating} onPress={()=>void organize(item,'archived')} style={m.tab}><Text style={s.note}>{item.organization.archived?'Move to Inbox':'Archive'}</Text></Pressable>
    </View>}</View>} /></View>;
}
export function Conversation({ route, navigation }: NativeStackScreenProps<RootRoutes, 'Conversation'>) {
  const insets = useSafeAreaInsets();
  const { request, locked, inactive } = useSession(), base = `relationships/connections/${route.params.id}`;
  const [messages, setMessages] = useState<Message[]>([]), [account, setAccount] = useState(''), [canSend, setCanSend] = useState(false), [unavailable, setUnavailable] = useState(false), [nextBefore, setNextBefore] = useState<string | null>(null), [moreNew, setMoreNew] = useState(false), [draft, setDraft] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState(''), [loading, setLoading] = useState(false), [sending, setSending] = useState(false), [safety, setSafety] = useState(false);
  const [paused,setPaused]=useState(false);
  const before = useRef<string | null>(null), latest = useRef(0), flight = useRef(false), sendFlight = useRef(false), active = useRef(false), retry = useRef<{ body: string; key: string } | null>(null), generation = useRef(0);
  const history = useCallback(async (mode: 'latest' | 'before' | 'after' = 'after') => {
    if (flight.current || !active.current || AppState.currentState !== 'active') return;
    const epoch = generation.current; flight.current = true; setLoading(true);
    const query = mode === 'before' && before.current ? `?before=${before.current}` : mode === 'after' && latest.current ? `?after=${latest.current}` : '';
    try {
      const result = await request<History>(`${base}/history${query}`);
      if (!active.current || epoch !== generation.current) return;
      setAccount(result.account); setCanSend(result.connection.canSend); setPaused(Boolean(result.connection.paused)); setUnavailable(false); setError(''); setMoreNew(result.hasMoreAfter);
      setMessages(old => [...new Map([...old, ...result.messages].map(message => [message.id, message])).values()].sort((a, b) => a.sequence - b.sequence));
      if (mode !== 'after' || !latest.current) { before.current = result.nextBefore; setNextBefore(result.nextBefore); }
      if (result.messages.length) latest.current = Math.max(latest.current, result.messages[result.messages.length - 1].sequence);
      if (latest.current && active.current && AppState.currentState === 'active') await request(`${base}/read`, { method: 'POST', body: { through: latest.current } });
    } catch (e) {
      if (!active.current || epoch !== generation.current) return;
      if (e instanceof ApiError && [403, 404].includes(e.status)) { setMessages([]); setDraft(''); retry.current = null; setUnavailable(true); setCanSend(false); }
      setError(errorText(e));
    } finally { if (epoch === generation.current) { flight.current = false; if (active.current) setLoading(false); } }
  }, [base, request]);
  useFocusEffect(useCallback(() => {
    if (locked || inactive) return;
    active.current = true; generation.current++; flight.current = false;
    void history('after'); const timer = setInterval(() => { if (!sendFlight.current) void history('after'); }, 10000);
    return () => { active.current = false; generation.current++; flight.current = false; clearInterval(timer); };
  }, [history, locked, inactive]));
  async function send() {
    const body = draft.trim(); if (!body || sendFlight.current || !canSend || flight.current) return;
    const epoch = generation.current; sendFlight.current = true; setSending(true); setError('');
    if (!retry.current || retry.current.body !== body) retry.current = { body, key: Crypto.randomUUID() };
    try {
      await request(`${base}/messages`, { method: 'POST', body: { text: body, clientId: retry.current.key } });
      if (!active.current || epoch !== generation.current) return;
      setDraft(''); retry.current = null; setNotice('Message sent.'); await history('after');
    } catch (e) { if (active.current && epoch === generation.current) { setError(errorText(e)); if (e instanceof ApiError && [403, 404].includes(e.status)) { setMessages([]); setCanSend(false); setUnavailable(true); } } }
    finally { sendFlight.current = false; setSending(false); }
  }
  function safetyAction(operation: 'report' | 'block' | 'close') {
    Alert.alert(operation === 'report' ? 'Report this conversation?' : operation === 'block' ? 'Block this member?' : 'End this connection?', operation === 'report' ? 'A concern will be saved for review. This does not contact emergency services.' : 'This closes the connection permanently. Unblocking does not restore it.', [
      { text: 'Cancel', style: 'cancel' }, { text: operation === 'report' ? 'Report concern' : 'Confirm', style: 'destructive', onPress: async () => {
        setSending(true); setError(''); try { await request(`${base}/${operation}`, { method: 'POST', body: operation === 'report' ? { reason: 'other', details: 'Review requested from the Android conversation safety controls.', block: false } : {} });
          setNotice(operation === 'report' ? 'Concern recorded for review.' : 'Connection closed.');
          if (operation !== 'report') { generation.current++; flight.current = false; setMessages([]); setDraft(''); retry.current = null; setUnavailable(true); setCanSend(false); }
        } catch (e) { setError(errorText(e)); } finally { setSending(false); }
      } },
    ]);
  }
  return <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}><PrivateScreen />
    <View style={{ padding: 16, gap: 9, borderBottomWidth: 1, borderBottomColor: colors.border }}><Text style={s.note}>{unavailable ? 'Connection unavailable' : paused ? 'Taking a little space · Conversation paused' : canSend ? 'Mutual consent · Say something thoughtful' : 'She begins when she’s ready.'}</Text><Pressable accessibilityRole="button" accessibilityLabel="Our connection journey" onPress={()=>navigation.navigate('Journey',{id:route.params.id,name:route.params.name})} style={{minHeight:44,justifyContent:'center'}}><Text style={{color:colors.rose,fontSize:13}}>Our connection journey →</Text></Pressable><Pressable accessibilityRole="button" accessibilityLabel="Conversation safety" onPress={() => setSafety(!safety)} style={{ minHeight: 40, justifyContent: 'center' }}><Text style={{ color: colors.rose, fontSize: 12 }}>◇  Conversation safety {safety ? '−' : '+'}</Text></Pressable>{safety && <View style={{ gap: 10 }}><Text style={s.note}>No emergency response is dispatched. Blocking or ending permanently closes this connection.</Text><Button title="Report a concern" secondary disabled={sending} onPress={() => safetyAction('report')} /><Button title="Block & close" secondary danger disabled={sending} onPress={() => safetyAction('block')} /><Button title="End connection" secondary disabled={sending} onPress={() => safetyAction('close')} /></View>}<Notice text={error} error />{notice && <Text accessibilityLiveRegion="polite" style={s.note}>{notice}</Text>}</View>
    <FlatList data={[...messages].reverse()} inverted keyExtractor={item => item.id} contentContainerStyle={{ padding: 17, gap: 12, flexGrow: 1 }} keyboardShouldPersistTaps="handled" initialNumToRender={20} maxToRenderPerBatch={15} windowSize={7}
      ListFooterComponent={nextBefore ? <Button title="Load earlier messages" secondary busy={loading} disabled={sending} onPress={() => { void history('before'); }} /> : undefined}
      ListEmptyComponent={<View style={{ transform: [{ scaleY: -1 }], paddingVertical: 30 }}><Text style={s.note}>{loading ? 'Loading your conversation…' : unavailable ? 'This connection is unavailable.' : 'A thoughtful hello can be the start of something meaningful.'}</Text></View>}
      renderItem={({ item }) => <View style={[m.bubble, item.sender === account && m.mine]}><Text style={s.body}>{item.body}</Text><Text style={[s.note, { fontSize: 10 }]}>{new Date(item.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</Text></View>} />
    {moreNew && <Button title="Load more new messages" secondary busy={loading} onPress={() => { void history('after'); }} />}
    <View style={{ padding: 16, paddingBottom: Math.max(16, insets.bottom + 10), gap: 10, backgroundColor: colors.panel, borderTopWidth: 1, borderTopColor: colors.border }}><Field label="Your message" value={draft} onChangeText={setDraft} multiline maxLength={2000} editable={canSend && !sending && !unavailable} placeholder={paused ? 'Conversation paused. Your history stays available.' : canSend ? 'A little curiosity goes a long way…' : 'Waiting for consent or her first hello.'} style={{ minHeight: 60, maxHeight: 130 }} /><Button title={sending ? 'Sending…' : 'Send message'} icon="arrow-up" busy={sending} disabled={!canSend || unavailable || !draft.trim() || loading} onPress={send} /></View>
  </KeyboardAvoidingView>;
}
const m = StyleSheet.create({ tab:{minHeight:44,justifyContent:'center',paddingHorizontal:10,borderRadius:12,borderWidth:1,borderColor:colors.border}, activeTab:{backgroundColor:colors.raised,borderColor:colors.rose}, person: { flexDirection: 'row', gap: 13, alignItems: 'center', paddingVertical: 20, borderBottomWidth: 1, borderBottomColor: colors.border }, avatar: { height: 53, width: 53, borderRadius: 20, backgroundColor: colors.raised, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#5A4054' }, initial: { color: colors.rose, fontFamily: 'serif', fontSize: 24 }, count: { backgroundColor: colors.rose, borderRadius: 15, minWidth: 24, height: 24, paddingHorizontal: 6, justifyContent: 'center', alignItems: 'center' }, bubble: { padding: 14, borderRadius: 20, borderBottomLeftRadius: 5, backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.border, maxWidth: '88%', alignSelf: 'flex-start', gap: 5 }, mine: { alignSelf: 'flex-end', backgroundColor: '#3E2A3D', borderColor: '#67465D', borderBottomLeftRadius: 20, borderBottomRightRadius: 5 } });
