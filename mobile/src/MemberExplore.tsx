import React, {useCallback, useRef, useState} from 'react';
import {FlatList, Pressable, Text, View} from 'react-native';
import {useFocusEffect, useNavigation} from '@react-navigation/native';
import {NativeStackNavigationProp} from '@react-navigation/native-stack';
import fields from '../../shared/profile-fields.json';
import {Profile, PublicMember} from './api';
import {RootRoutes} from './navigation';
import {useSession} from './session';
import {useResource} from './useResource';
import {Button, Card, colors, errorText, Field, Intro, Notice, Pill, PrivateScreen, Row, s, Screen} from './ui';
type Page = {items: PublicMember[]; nextCursor: string | null; remaining: number; limit: number; resetsAt: string};
const initialFilters = {city:'',relationshipGoal:'',languages:'',educationLevel:'',petPreference:'',foodPreferences:'',sports:''};
export function MemberExplore() {
  const nav=useNavigation<NativeStackNavigationProp<RootRoutes>>(), {request,locked,inactive}=useSession(), owner=useResource<Profile>('profiles/me');
  const [people,setPeople]=useState<PublicMember[]>([]),[filters,setFilters]=useState(initialFilters),[applied,setApplied]=useState(initialFilters),[nextCursor,setCursor]=useState<string|null>(null),[started,setStarted]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[remaining,setRemaining]=useState<number|null>(null),[open,setOpen]=useState(''),[showFilters,setShowFilters]=useState(false);
  const [advanced,setAdvanced]=useState(false);
  const generation=useRef(0),visible=useRef(false),flight=useRef(false);
  useFocusEffect(useCallback(()=>{visible.current=true;setBusy(false);return()=>{visible.current=false;generation.current++;flight.current=false;};},[]));
  async function discover(reset:boolean) {
    if(flight.current||locked||inactive)return;flight.current=true;setBusy(true);setError('');setNotice('');const epoch=generation.current;
    const selected=reset?filters:applied, params=Object.entries(selected).filter(([,value])=>value.trim()).map(([key,value])=>`${key}=${encodeURIComponent(value.trim())}`);
    if(!reset&&nextCursor)params.push('after='+nextCursor);
    try {const page=await request<Page>('profiles/discovery'+(params.length?'?'+params.join('&'):''));if(!visible.current||generation.current!==epoch)return;setPeople(old=>reset?page.items:[...new Map([...old,...page.items].map(p=>[p.id,p])).values()]);setCursor(page.nextCursor);setApplied(selected);setStarted(true);setRemaining(page.remaining);setShowFilters(false);if(!page.items.length)setNotice(page.nextCursor?'No matching profiles in this batch. You can keep exploring.':'No more profiles with these shared details. Try adjusting your search.');}
    catch(e){if(visible.current&&generation.current===epoch)setError(errorText(e));}
    finally{if(generation.current===epoch){flight.current=false;setBusy(false);}}
  }
  async function choose(person:PublicMember,pass=false) {
    if(flight.current)return;flight.current=true;setBusy(true);setError('');const epoch=generation.current;
    try {await request(pass?'profiles/me/passes':'relationships/connections',{method:'POST',body:pass?{subject:person.id}:{recipient:person.id}});if(!visible.current||generation.current!==epoch)return;if(pass)setPeople(old=>old.filter(p=>p.id!==person.id));setNotice(pass?'Suggestion hidden. Restore hidden suggestions from Discovery privacy.':'Interest sent. He can choose whether to accept.');}
    catch(e){if(visible.current&&generation.current===epoch)setError(errorText(e));}
    finally{if(generation.current===epoch){flight.current=false;setBusy(false);}}
  }
  if(!owner.data?.verified)return <><PrivateScreen /><Screen><Intro eyebrow="TRUST BEFORE THE FIRST HELLO" title="A thoughtful beginning." subtitle="Member discovery opens after identity verification. Your profile and privacy choices are available now." /><Notice text={owner.error} error /><Card><Row icon="shield-checkmark-outline" title="Real people. Real intention." detail="The identity provider is not connected in this local pilot. No account receives verification simply by signing up." /><Button title="Complete your profile" icon="create-outline" onPress={()=>nav.navigate('EditProfile')} /><Button title="Discovery privacy" secondary onPress={()=>nav.navigate('DiscoverySettings')} /><Button title="Your connections" secondary onPress={()=>nav.navigate('Connections')} /></Card></Screen></>;
  return <View style={s.screen}><PrivateScreen /><FlatList data={people} keyExtractor={p=>p.id} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled"
    ListHeaderComponent={<View style={{gap:16,paddingBottom:12}}><Intro eyebrow="LOOK FOR A LITTLE SHARED GROUND" title="Find your kind of connection." subtitle="Explore verified member profiles, with only the details they choose to share." /><View style={s.wrap}><Button title="Your connections" secondary icon="heart-outline" onPress={()=>nav.navigate('Connections')} /><Button title="Filters" secondary icon="options-outline" onPress={()=>setShowFilters(!showFilters)} /></View><Pressable accessibilityRole="button" onPress={()=>nav.navigate('DiscoverySettings')} style={{paddingVertical:8}}><Text style={{color:colors.rose,fontSize:13}}>Your discovery privacy →</Text></Pressable><Notice text={error || owner.error} error /><Notice text={notice} />
    {(!started||showFilters)&&<Card><Field label="City · included in Free" value={filters.city} onChangeText={v=>setFilters({...filters,city:v})} placeholder="Search a shared city" maxLength={100} /><Text style={s.note}>Additional filters require Plus or above. Server limits and field privacy always apply.</Text><Button title={advanced?'Hide advanced filters':'Advanced filters · Plus'} secondary onPress={()=>setAdvanced(!advanced)}/>{advanced&&Object.entries(filters).filter(([key])=>key!=='city').map(([key,value])=><Field key={key} label={(fields.find(f=>f.key===key)?.label||key)+' · Plus'} value={value} maxLength={100} onChangeText={v=>setFilters({...filters,[key]:v})} />)}<Button title="Explore members" icon="search-outline" busy={busy} onPress={()=>{void discover(true);}} /></Card>}
    {remaining!==null&&<Pill>{remaining} new profile discoveries left today</Pill>}{started&&<Text style={s.note}>Shared ground highlights exact shared answers. AI is inactive; no relationship-success score is calculated.</Text>}</View>}
    ListEmptyComponent={started&&!busy?<Card><Text style={s.heading}>A little room for possibility.</Text><Text style={s.note}>Adjust your filters or return as more verified members join.</Text></Card>:undefined}
    ListFooterComponent={started?<View style={{gap:15,paddingTop:8}}>{nextCursor&&<Button title="Keep exploring" secondary busy={busy} onPress={()=>{void discover(false);}} />}<Button title="Start a new search" secondary disabled={busy} onPress={()=>{void discover(true);}} /></View>:undefined}
    renderItem={({item})=><Card><View style={{flexDirection:'row',alignItems:'center',gap:14}}><View style={{height:65,width:65,borderRadius:23,backgroundColor:colors.raised,justifyContent:'center',alignItems:'center',borderWidth:1,borderColor:'#67465D'}}><Text style={{color:colors.rose,fontFamily:'serif',fontSize:31}}>{item.name.charAt(0)}</Text></View><View style={{flex:1,gap:6}}><Text style={s.heading}>{item.name}</Text><Pill icon="shield-checkmark-outline">Identity verified</Pill></View></View><Text style={s.body}>{item.bio}</Text>
      {item.sharedGround.signals.map(signal=><View key={signal.key} style={{gap:4}}><Text style={[s.note,{color:colors.rose}]}>{signal.label}</Text><Text style={s.body}>{signal.values.join(' · ')}</Text></View>)}
      <Button title={open===item.id?'Close shared profile':'View shared profile details'} secondary onPress={()=>setOpen(open===item.id?'':item.id)} />
      {open===item.id&&Object.entries(item.details).map(([key,value])=><View key={key} style={{gap:5,paddingVertical:7}}><Text style={s.note}>{fields.find(f=>f.key===key)?.label||key}</Text><Text style={s.body}>{value}</Text></View>)}
      {owner.data?.gender==='woman'&&item.gender==='man'&&<Button title={`Show interest in ${item.name}`} icon="heart-outline" busy={busy} onPress={()=>{void choose(item);}} />}
      {owner.data?.gender==='man'&&<Text style={s.note}>Women initiate interest. Your incoming interests appear in Connections.</Text>}
      <Button title="Hide this suggestion" secondary disabled={busy} onPress={()=>{void choose(item,true);}} />
    </Card>} /></View>;
}
export function DiscoverySettings() {
  const {request}=useSession(), resource=useResource<{visibility:'discoverable'|'hidden';version:number}>('profiles/me/discovery');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  async function visibility() {if(!resource.data)return;setBusy(true);setError('');try {await request('profiles/me/discovery',{method:'PUT',body:{visibility:resource.data.visibility==='hidden'?'discoverable':'hidden',version:resource.data.version}});await resource.refresh();setNotice('Your discovery visibility has been saved.');}catch(e){setError(errorText(e));await resource.refresh();}finally{setBusy(false);}}
  async function restore() {setBusy(true);setError('');try {await request('profiles/me/passes',{method:'DELETE',body:{}});setNotice('Hidden suggestions restored. Existing blocks remain in place.');}catch(e){setError(errorText(e));}finally{setBusy(false);}}
  return <><PrivateScreen /><Screen><Intro eyebrow="YOUR SPACE. YOUR CHOICE." title="Discovery privacy." subtitle="Choose when you appear to new people. Existing connections stay available." /><Notice text={error||resource.error} error /><Notice text={notice} /><Card><Row icon={resource.data?.visibility==='hidden'?'eye-off-outline':'eye-outline'} title={resource.data?resource.data.visibility==='hidden'?'Hidden from new discovery':'Available in member discovery':'Your visibility'} detail="Hiding removes you from new discovery and new connection requests. It does not restore or remove blocks." /><Button title={resource.data?.visibility==='hidden'?'Appear in discovery':'Hide my profile from discovery'} secondary busy={busy} disabled={!resource.data} onPress={()=>{void visibility();}} /></Card><Card><Text style={s.heading}>A fresh look at your suggestions</Text><Text style={s.note}>Bring back profiles you chose to pass. Your daily discovery allowance still applies.</Text><Button title="Restore hidden suggestions" secondary disabled={busy} onPress={()=>{void restore();}} /></Card><Button title="Refresh privacy settings" secondary busy={resource.loading} onPress={()=>{void resource.refresh();}} /><Text style={s.note}>Save your profile first to enable these settings. Optional profile fields have separate sharing switches in your profile editor.</Text></Screen></>;
}
