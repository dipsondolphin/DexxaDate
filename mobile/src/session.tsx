import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';
import { api, ApiError, LoginResult, origin } from './api';
import { validSession } from '../security-policy.mjs';
type Session = { token: string; expiresAt: number; origin: string };
type Options = { method?: string; body?: unknown; signal?: AbortSignal };
type SessionContext = { session: Session | null; saved: boolean; locked: boolean; inactive: boolean; notice: string;
  accept: (result: LoginResult) => Promise<void>; request: <T>(path: string, options?: Options) => Promise<T>;
  signOut: () => Promise<void>; saveBiometric: () => Promise<void>; removeBiometric: () => Promise<void>; unlock: () => Promise<void> };
const Context = createContext<SessionContext | null>(null);
const key = 'solace.biometric-session.v1', hint = 'solace.has-biometric-session.v1';
const storeOptions = { requireAuthentication: true, authenticationPrompt: 'Unlock your Solace session', keychainService: 'solace-authenticated-session-v1' };
export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null), [saved, setSaved] = useState(false), [locked, setLocked] = useState(false), [inactive, setInactive] = useState(AppState.currentState !== 'active'), [notice, setNotice] = useState('');
  const current = useRef<Session | null>(null), savedRef = useRef(false), prompting = useRef(false);
  const removeBiometric = useCallback(async () => {
    await SecureStore.deleteItemAsync(key, storeOptions);
    await SecureStore.deleteItemAsync(hint);
    savedRef.current = false; setSaved(false);
  }, []);
  const clear = useCallback(async (message = '') => {
    current.current = null; setSession(null); setLocked(false); setNotice(message);
    await removeBiometric();
  }, [removeBiometric]);
  useEffect(() => { let active = true; SecureStore.getItemAsync(hint).then(v => { if (active) { savedRef.current = v === 'yes'; setSaved(v === 'yes'); } }).catch(() => {}); return () => { active = false; }; }, []);
  const request = useCallback(async <T,>(path: string, options?: Options): Promise<T> => {
    const s = current.current;
    if (!s || !validSession(s)) { await clear('Your session expired. Please sign in again.'); throw new ApiError(401, 'Please sign in again.'); }
    try {
      const result = await api<T>(path, s.token, options);
      if (current.current?.token !== s.token) throw new ApiError(401, 'This session has ended.');
      return result;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401 && current.current?.token === s.token) await clear('Your session ended. Please sign in again.');
      throw e;
    }
  }, [clear]);
  const accept = useCallback(async (result: LoginResult) => {
    const next = { token: result.token, expiresAt: Date.now() + result.expiresIn * 1000, origin };
    if (!validSession(next)) throw new Error('The server returned an invalid session.');
    await removeBiometric(); current.current = next; setSession(next); setLocked(false); setNotice('');
  }, [removeBiometric]);
  const unlock = useCallback(async () => {
    if (prompting.current) return;
    prompting.current = true;
    try {
      if (current.current) {
        const result = await LocalAuthentication.authenticateAsync({ promptMessage: 'Unlock Solace', biometricsSecurityLevel: 'strong', disableDeviceFallback: true, cancelLabel: 'Keep locked' });
        if (!result.success) return;
        await request('auth/sessions');
      } else {
        const value = await SecureStore.getItemAsync(key, storeOptions);
        if (!value) { await clear('Saved session unavailable. Please sign in again.'); return; }
        let next: Session;
        try { next = JSON.parse(value); } catch { await clear('Please sign in again.'); return; }
        if (!validSession(next) || next.origin !== origin) { await clear('Saved session expired. Please sign in again.'); return; }
        // A local biometric never bypasses the live server session authority.
        await api('auth/sessions', next.token);
        current.current = next; setSession(next);
      }
      setLocked(false); setNotice('');
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) await clear('Your session ended. Please sign in again.');
      else setNotice('Unlock was not completed. Try again or sign in with your password.');
    } finally { prompting.current = false; }
  }, [clear, request]);
  const saveBiometric = useCallback(async () => {
    const s = current.current;
    if (!s || !validSession(s)) throw new Error('Sign in again before enabling biometric unlock.');
    if (!SecureStore.canUseBiometricAuthentication()) throw new Error('Enroll a supported secure biometric on this device first.');
    prompting.current = true;
    try {
      const check = await LocalAuthentication.authenticateAsync({ promptMessage: 'Enable biometric unlock', biometricsSecurityLevel: 'strong', disableDeviceFallback: true });
      if (!check.success) throw new Error('Biometric confirmation was not completed.');
      await SecureStore.setItemAsync(key, JSON.stringify(s), storeOptions);
      if (current.current?.token !== s.token || !validSession(s)) { await removeBiometric(); throw new Error('Your session ended. Please sign in again.'); }
      await SecureStore.setItemAsync(hint, 'yes'); savedRef.current = true; setSaved(true);
    } finally { prompting.current = false; }
  }, [removeBiometric]);
  const signOut = useCallback(async () => {
    const s = current.current;
    let remoteFailed = false;
    try { if (s) await api('auth/logout', s.token, { method: 'POST', body: {} }); } catch { remoteFailed = true; }
    await clear(remoteFailed ? 'Signed out on this device. The server could not confirm revocation. The session expires at its scheduled time.' : 'Signed out.');
  }, [clear]);
  useEffect(() => { if (!session) return; const timer = setTimeout(() => { void clear('Your session expired. Please sign in again.'); }, Math.max(0, session.expiresAt - Date.now())); return () => clearTimeout(timer); }, [session, clear]);
  useEffect(() => { const subscription = AppState.addEventListener('change', state => {
    setInactive(state !== 'active');
    if (state !== 'active' && current.current && savedRef.current && !prompting.current) setLocked(true);
    if (state === 'active' && current.current && !validSession(current.current)) void clear('Your session expired. Please sign in again.');
  }); return () => subscription.remove(); }, [clear]);
  return <Context.Provider value={{ session, saved, locked, inactive, notice, accept, request, signOut, saveBiometric, removeBiometric, unlock }}>{children}</Context.Provider>;
}
export function useSession() { const value = useContext(Context); if (!value) throw new Error('Session provider required'); return value; }
