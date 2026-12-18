import { apiOrigin } from '../security-policy.mjs';
export const localPreview = process.env.EXPO_PUBLIC_LOCAL_PREVIEW === '1';
let origin = '', configurationError = '';
try { origin = apiOrigin(process.env.EXPO_PUBLIC_API_URL, localPreview); }
catch (e) { configurationError = (e as Error).message; }
export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }
export async function api<T>(path: string, token?: string, options: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  if (configurationError) throw new ApiError(503, configurationError);
  if (!/^[a-z][a-z0-9/-]*(\?[^#]*)?$/.test(path)) throw new ApiError(400, 'Invalid API route.');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  options.signal?.addEventListener('abort', cancel);
  if (options.signal?.aborted) controller.abort();
  const timer = setTimeout(cancel, 10000);
  try {
    const response = await fetch(`${origin}/api/${path}`, { method: options.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: options.body === undefined ? undefined : JSON.stringify(options.body), signal: controller.signal,
      redirect: 'error', credentials: 'omit' });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new ApiError(response.status, data?.error || data?.message || 'This request could not be completed.');
    return data as T;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(503, 'Services are unavailable. Check your connection and try again.');
  } finally { clearTimeout(timer); options.signal?.removeEventListener('abort', cancel); }
}
export { origin };
export type LoginResult = { token: string; expiresIn: number };
export type Profile = { id: string; name: string; bio: string; gender: string; verified: number; isDraft?: boolean; details: Record<string, string>; sharedFields: string[]; completion: { percent: number; completed: number; total: number } };
export type Thread = { id: string; memberName: string; status: string; available: boolean; canSend: boolean; initiator: string; recipient: string; started: number; paused?: boolean; stage?: string; unread: number; lastMessage: { body: string; sequence: number } | null; organization?:{favorite:boolean;archived:boolean;version:number} };
export type Message = { id: string; sender: string; body: string; created_at: string; sequence: number };
export type History = { account: string; connection: Pick<Thread, 'canSend' | 'initiator' | 'started' | 'paused'>; messages: Message[]; nextBefore: string | null; hasMoreAfter: boolean };
export type Journey = {id: string; stage: string; proposedStage: string | null; paused: boolean; version: number; started: boolean; womanInitiated: boolean; canPropose: boolean; canRespond: boolean; stages: {id: string; label: string; description: string}[]; events?: {id: number; actor: string; event: string; stage: string; created_at: string}[]};
export type PublicMember = Pick<Profile, 'id' | 'name' | 'bio' | 'gender' | 'verified' | 'details'> & {cursor: string; sharedGround: {count: number; explanation: string; signals: {key: string; label: string; values: string[]}[]}};
