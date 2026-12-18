import React,{useCallback,useEffect,useRef,useState} from 'react';
import {Linking,Modal,Platform,Text,View} from 'react-native';
import Purchases,{PurchasesPackage} from 'react-native-purchases';
import {WebView} from 'react-native-webview';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import {SafeAreaView} from 'react-native-safe-area-context';
import {useSession} from './session';
import {useResource} from './useResource';
import {localPreview} from './api';
import {membershipBrowserUrl} from '../security-policy.mjs';
import {Button,Card,Field,Intro,Notice,PrivateScreen,s,Screen,Pill} from './ui';

export function NativeMembershipScreen(){
  const webOrigin = process.env.EXPO_PUBLIC_BILLING_WEB_ORIGIN;
  if (webOrigin) return <BrowserMembershipScreen origin={webOrigin} />;
  return <StoreMembershipScreen />;
}

function BrowserMembershipScreen({origin}: {origin: string}){
  const membership = useResource<{name: string}>('membership/me');
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const launch = useRef(false);

  async function openCheckout(){
    if (launch.current) return;
    launch.current = true;
    setOpening(true);
    setError('');
    try {
      await Linking.openURL(membershipBrowserUrl(origin, localPreview));
    } catch {
      setError('We could not open membership in your browser. Try again.');
    } finally {
      launch.current = false;
      setOpening(false);
    }
  }

  return <><PrivateScreen/><Screen>
    <Intro eyebrow="A LITTLE MORE POSSIBILITY" title="Make room for more." subtitle="Manage your DexxaDate membership on the web."/>
    <Notice text={error} error/>
    <Card>
      <Text style={s.heading}>Membership checkout</Text>
      <Text style={s.body}>Sign in with the same DexxaDate account in your browser to see plans and payment options.</Text>
      <Button title="Open checkout in browser" busy={opening} onPress={()=>void openCheckout()}/>
    </Card>
    <Card>
      <Text style={s.heading}>Your confirmed membership</Text>
      <Notice text={membership.error} error/>
      <Text style={s.body}>{membership.data?.name ?? 'Your membership will appear here after it loads.'}</Text>
      <Button title="Refresh membership" secondary busy={membership.loading} onPress={()=>void membership.refresh()}/>
    </Card>
  </Screen></>;
}

function StoreMembershipScreen(){
  const {request}=useSession();
  const [packages,setPackages]=useState<PurchasesPackage[]>([]),[catalog,setCatalog]=useState<{storeProductId:string;sku:string;kind:string}[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[memberships,setMemberships]=useState<{sku:string;periodEnd:string}[]>([]);
  const initialized=useRef(false),source=Platform.OS==='ios'?'APPLE':'GOOGLE';
  const refresh=useCallback(async()=>{
    const current=await request<{items:{sku:string;periodEnd:string}[]}>('platform/billing/mobile/entitlements');setMemberships(current.items);
  },[request]);
  useEffect(()=>{let active=true;void(async()=>{
    const key=Platform.OS==='ios'?process.env.EXPO_PUBLIC_REVENUECAT_APPLE_KEY:process.env.EXPO_PUBLIC_REVENUECAT_GOOGLE_KEY;
    const appId=process.env.EXPO_PUBLIC_REVENUECAT_APP_ID;
    if(!key||!appId)throw Error('Membership purchases are not available yet.');
    const profile=await request<{id:string}>('profiles/me');
    if(await Purchases.isConfigured()){if(await Purchases.getAppUserID()!==profile.id)await Purchases.logIn(profile.id);}
    else Purchases.configure({apiKey:key,appUserID:profile.id});
    const [offers,products]=await Promise.all([Purchases.getOfferings(),request<{products:{storeProductId:string;sku:string;kind:string}[]}>('platform/billing/mobile/catalog?source='+source+'&appId='+encodeURIComponent(appId))]);
    if(!active)return;
    initialized.current=true;setCatalog(products.products);setPackages((offers.current?.availablePackages??[]).filter(pkg=>products.products.some(p=>p.storeProductId===pkg.product.identifier)));
    await request('platform/billing/mobile/sync',{method:'POST',body:{}});await refresh();
  })().catch(e=>{if(active)setError((e as Error).message);});return()=>{active=false;initialized.current=false;};},[request,refresh,source]);
  async function purchase(pkg:PurchasesPackage){
    if(busy||!initialized.current)return;setBusy(true);setError('');setNotice('');let reservation:string|undefined;
    try{
      const product=catalog.find(p=>p.storeProductId===pkg.product.identifier);if(!product)throw Error('This purchase is not available.');
      if(product.kind==='SUBSCRIPTION')reservation=(await request<{id:string}>('platform/billing/mobile/reservations',{method:'POST',body:{sku:product.sku,source}})).id;
      await Purchases.purchasePackage(pkg);
      await request('platform/billing/mobile/sync',{method:'POST',body:{}});await refresh();
      setNotice('Your purchase was received. Your account updates after the store confirms payment.');
    }catch(e){
      if((e as {userCancelled?:boolean}).userCancelled){if(reservation)await request('platform/billing/mobile/reservations/'+reservation+'/release',{method:'POST',body:{purchaseCancelled:true}}).catch(()=>{});setNotice('Purchase cancelled.');}
      else setError('Your purchase could not be confirmed yet. Restore purchases before trying again.');
    }finally{setBusy(false);}
  }
  async function restore(){if(busy||!initialized.current)return;setBusy(true);setError('');try{await Purchases.restorePurchases();await request('platform/billing/mobile/sync',{method:'POST',body:{}});await refresh();setNotice('Your store purchases have been checked. Confirmed access appears below.');}catch{setError('We could not restore your purchases. Check your connection and try again.');}finally{setBusy(false);}}
  return <><PrivateScreen/><Screen><Intro eyebrow="A LITTLE MORE POSSIBILITY" title="Make room for more." subtitle="Choose the membership that fits your journey."/><Notice text={error} error/><Notice text={notice}/>{packages.map(pkg=><Card key={pkg.identifier}><Pill>{pkg.product.subscriptionPeriod?'Membership':'A thoughtful extra'}</Pill><Text style={s.heading}>{pkg.product.title}</Text><Text style={s.title}>{pkg.product.priceString}</Text><Text style={s.body}>{pkg.product.description}</Text><Button title="Continue with your store" busy={busy} onPress={()=>void purchase(pkg)}/><Text style={s.note}>Subscriptions renew automatically unless cancelled in your store settings. Review the exact price and billing period in the store confirmation.</Text></Card>)}{!packages.length&&<Card><Text style={s.body}>Available memberships will appear here when purchases are ready.</Text></Card>}<Button title="Restore purchases" secondary busy={busy} onPress={()=>void restore()}/><Card><Text style={s.heading}>Your confirmed membership</Text>{memberships.length?memberships.map(item=><Text key={item.sku} style={s.body}>{item.sku.replaceAll('_',' ')} · until {new Date(item.periodEnd).toLocaleDateString()}</Text>):<Text style={s.note}>Your active membership will appear here after confirmation.</Text>}</Card></Screen></>;
}

export function NativeVerificationScreen(){
  const {request}=useSession();
  const [status,setStatus]=useState<any>(null),[phone,setPhone]=useState(''),[code,setCode]=useState(''),[challenge,setChallenge]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[ticket,setTicket]=useState('');
  const refresh=useCallback(async()=>setStatus(await request('platform/verification')),[request]);
  useEffect(()=>{void refresh().catch(e=>setError((e as Error).message));},[refresh]);
  async function otp(){if(busy)return;setBusy(true);setError('');try{
    if(challenge){await request('platform/verification/contact/verify',{method:'POST',body:{challengeId:challenge,code}});setChallenge('');setCode('');setNotice('Your phone is confirmed.');await refresh();}
    else{let device=await SecureStore.getItemAsync('solace-otp-device');if(!device){device=Crypto.randomUUID();await SecureStore.setItemAsync('solace-otp-device',device);}
      const result=await request<{challengeId:string}>('platform/verification/contact/request',{method:'POST',body:{phone,device}});setChallenge(result.challengeId);setNotice('Enter the code sent to your phone. It expires in five minutes.');}
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  const cameraOrigin=process.env.EXPO_PUBLIC_VERIFICATION_WEB_ORIGIN??'';
  const safeOrigin=(()=>{try{const u=new URL(cameraOrigin);return u.protocol==='https:'&&!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash?u.origin:'';}catch{return '';}})();
  async function openCamera(purpose:"CAMERA"|"IDENTITY"="CAMERA"){if(busy)return;setBusy(true);setError('');try{
    if(!safeOrigin)throw Error('Camera verification is not available yet.');
    const result=await request<{ticket:string}>('platform/verification/camera-tickets',{method:'POST',body:{purpose}});setTicket(result.ticket);
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  const completed=status?.tiers?.filter((t:any)=>t.outcome==='PASSED').length??0;
  return <><PrivateScreen/><Screen><Intro eyebrow="CONFIDENCE AT EVERY STEP" title="Your trust journey." subtitle="Confirm your contact details, then show the real you."/><Notice text={error} error/><Notice text={notice}/>{status?.environment==='SANDBOX'&&<Notice text="Test preview. These checks do not grant live verification badges."/>}<Card><Text style={s.title}>{Math.round(completed/4*100)}%</Text><Text style={s.body}>{completed} of 4 checks complete</Text>{status?.tiers?.map((tier:any)=><Text style={s.note} key={tier.tier}>{tier.tier==='CONTACT'?'Email & phone':tier.tier==='PHOTO'?'Photo check':tier.tier==='AGE'?'Age assurance':'Identity'} · {tier.outcome==='PASSED'?'Complete':tier.outcome==='NEEDS_REVIEW'?'Under review':'Not complete'}</Text>)}</Card><Card><Text style={s.heading}>Your phone</Text><Field label={challenge?'Six-digit code':'Phone number with country code'} value={challenge?code:phone} onChangeText={challenge?setCode:setPhone} keyboardType={challenge?'number-pad':'phone-pad'} maxLength={challenge?6:16}/><Button title={challenge?'Confirm my code':'Send my code'} busy={busy} onPress={()=>void otp()}/><Button title="Confirm my email" secondary busy={busy} onPress={()=>{setBusy(true);void request('auth/email/request',{method:'POST',body:{}}).then(()=>setNotice('Check your inbox for a confirmation link.')).catch(e=>setError((e as Error).message)).finally(()=>setBusy(false));}}/></Card><Card><Text style={s.heading}>A face behind your profile.</Text><Text style={s.body}>The guided camera check compares your live capture with at least three approved profile photos. Read the privacy notice before consenting.</Text><Button title="Start private camera check" busy={busy} disabled={!status?.cameraEnabled} onPress={()=>void openCamera()}/><Button title="Verify my identification" secondary busy={busy} disabled={!status?.identityEnabled} onPress={()=>void openCamera("IDENTITY")}/><Text style={s.note}>Your identity document stays private. Additional identity checks may be needed to confirm your age or access high-trust features.</Text></Card><Button title="Refresh verification status" secondary busy={busy} onPress={()=>{void refresh().catch(e=>setError((e as Error).message));}}/></Screen>
  <Modal visible={!!ticket} animationType="slide" onRequestClose={()=>{setTicket('');void refresh();}}><SafeAreaView style={s.screen}><View style={{padding:12}}><Button title="Return to DexxaDate" secondary onPress={()=>{setTicket('');void refresh();}}/></View>{ticket&&safeOrigin&&<WebView source={{uri:safeOrigin+'/handoff',method:'POST',body:'ticket='+encodeURIComponent(ticket),headers:{'Content-Type':'application/x-www-form-urlencoded'}}} originWhitelist={[safeOrigin]} javaScriptEnabled domStorageEnabled={true} thirdPartyCookiesEnabled={false} sharedCookiesEnabled={false} allowFileAccess={false} allowUniversalAccessFromFileURLs={false} mixedContentMode="never" setSupportMultipleWindows={false}
    onShouldStartLoadWithRequest={event=>{try{return new URL(event.url).origin===safeOrigin;}catch{return false;}}}
    onMessage={event=>{if(event.nativeEvent.url?.startsWith(safeOrigin+'/camera')||event.nativeEvent.url?.startsWith(safeOrigin+'/identity')){try{if(JSON.parse(event.nativeEvent.data).event==='verification-updated')void refresh();}catch{}}}}
    onError={()=>setError('Your camera could not open. Return to your account and try again.')} onHttpError={()=>setError('Your camera link may have expired. Return and start again.')}/>}</SafeAreaView></Modal></>;
}
