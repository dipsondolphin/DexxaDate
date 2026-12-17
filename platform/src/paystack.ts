import {createHash, createHmac, timingSafeEqual} from 'node:crypto';
import {BillingEnvironment, CheckoutInput, PaymentProvider, ProviderError, ProviderWebhook, RefundInput, VerifiedTransaction} from './payment-provider';

interface Config {
  environment: BillingEnvironment;
  apiOrigin: string;
  checkoutOrigin: string;
  callbackUrl: string;
  secretKey: string;
  webhookSecret?: string;
}

type Fields = Record<string, unknown>;
function fields(v: unknown): Fields {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ProviderError('Invalid provider response');
  return v as Fields;
}
function str(v: unknown): string {
  if (typeof v !== 'string' || !v.length) throw new ProviderError('Provider field unavailable');
  return v;
}
function numeric(v: unknown): string {
  if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return String(v);
  if (typeof v === 'string' && /^\d{1,20}$/.test(v)) return v;
  throw new ProviderError('Invalid numeric provider field');
}
function date(v: unknown): Date | null {
  if (v == null || v === '') return null;
  const result = new Date(str(v));
  if (!Number.isFinite(result.getTime())) throw new ProviderError('Invalid provider timestamp');
  return result;
}
function code(v: string, prefix: string): string {
  if (typeof v !== 'string' || !v.startsWith(prefix) || !/^[a-zA-Z0-9_=-]{3,200}$/.test(v)) throw new ProviderError('Invalid provider code');
  return v;
}
function reference(v: string): string {
  if (typeof v !== 'string' || !/^[A-Za-z0-9.=-]{1,128}$/.test(v)) throw new ProviderError('Invalid payment reference');
  return v;
}
function amount(v: bigint): string {
  if (typeof v !== 'bigint' || v <= 0n || v > BigInt(Number.MAX_SAFE_INTEGER)) throw new ProviderError('Amount outside supported range');
  return v.toString();
}
function currencyCode(v: string): string {
  if (!/^[A-Z]{3}$/.test(v)) throw new ProviderError('Invalid currency');
  return v;
}
function emailAddress(v: string): string {
  if (typeof v !== 'string' || v.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new ProviderError('Invalid billing email');
  return v;
}
function httpsUrl(v: string): URL {
  const url = new URL(v);
  if (url.protocol !== 'https:' || url.username || url.password || url.port) throw new ProviderError('Invalid HTTPS provider URL');
  return url;
}
function recordMetadata(v: unknown): Fields {
  if (v == null || v === '') return {};
  if (typeof v === 'string') {
    try { return fields(JSON.parse(v)); } catch { throw new ProviderError('Invalid provider metadata'); }
  }
  return fields(v);
}
export class PaystackAdapter implements PaymentProvider {
  readonly source = 'WEB_PAYSTACK' as const;
  private readonly cfg: Readonly<Config>;
  constructor(config: Config, private readonly fetcher: typeof fetch = fetch) {
    const {environment, apiOrigin, checkoutOrigin, secretKey, callbackUrl} = config;
    if (!['SANDBOX','LIVE'].includes(environment) || !new RegExp('^sk_' + (environment === 'LIVE' ? 'live' : 'test') + '_[A-Za-z0-9]{12,}$').test(secretKey)) throw new ProviderError('Paystack key and billing mode must match');
    if (config.webhookSecret !== undefined && !/^whsec_[A-Za-z0-9_-]{12,}$/.test(config.webhookSecret)) throw new ProviderError('Invalid Paystack webhook signing configuration');
    if (httpsUrl(apiOrigin).href !== 'https://api.paystack.co/' || httpsUrl(checkoutOrigin).href !== 'https://checkout.paystack.com/') throw new ProviderError('Unexpected Paystack origin');
    httpsUrl(callbackUrl);
    this.cfg = Object.freeze({...config,apiOrigin:new URL(apiOrigin).origin,checkoutOrigin:new URL(checkoutOrigin).origin});
  }
  static fromEnv(): PaystackAdapter {
    return new PaystackAdapter({secretKey:str(process.env.PAYSTACK_SECRET_KEY),environment:str(process.env.BILLING_ENVIRONMENT) as BillingEnvironment,
      apiOrigin:str(process.env.PAYSTACK_API_ORIGIN),checkoutOrigin:str(process.env.PAYSTACK_CHECKOUT_ORIGIN),callbackUrl:str(process.env.PAYSTACK_CALLBACK_URL),
      webhookSecret:process.env.PAYSTACK_WEBHOOK_SECRET||undefined});
  }
  private mode(value: unknown) {
    if (value !== (this.cfg.environment === 'LIVE' ? 'live' : 'test')) throw new ProviderError('Provider environment mismatch');
  }
  private async request(path: string, body?: Fields): Promise<unknown> {
    const mutating = body !== undefined;
    try {
      const response = await this.fetcher(this.cfg.apiOrigin + path, {
        method: mutating ? 'POST' : 'GET', redirect:'error', signal:AbortSignal.timeout(10000),
        headers:{Authorization:'Bearer ' + this.cfg.secretKey, 'Content-Type':'application/json'},
        ...(mutating && {body:JSON.stringify(body)}),
      });
      if (!response.ok) {
        await response.body?.cancel();
        const transient = response.status >= 500 || [408,429].includes(response.status);
        // A repeated reference can produce a 400 even though its earlier payment exists.
        throw new ProviderError('Paystack request unsuccessful', mutating, transient);
      }
      const reader = response.body?.getReader();
      if (!reader) throw new ProviderError('Missing provider response', mutating);
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        for (;;) {
          const item = await reader.read();
          if (item.done) break;
          length += item.value.length;
          if (length > 512 * 1024) throw new ProviderError('Provider response exceeds limit', mutating);
          chunks.push(item.value);
        }
      } finally { await reader.cancel().catch(()=>{}); reader.releaseLock(); }
      const envelope = fields(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      if (envelope.status !== true) throw new ProviderError('Paystack declined request', mutating);
      return envelope.data;
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      throw new ProviderError('Paystack response unavailable', mutating, true);
    }
  }
  private transaction(raw: unknown, ref: string): VerifiedTransaction {
    const data = fields(raw);
    this.mode(data.domain);
    if (data.reference !== ref) throw new ProviderError('Transaction reference mismatch');
    const customer = fields(data.customer);
    const auth = data.authorization ? fields(data.authorization) : {};
    const plan = data.plan && typeof data.plan === 'object' ? fields(data.plan).plan_code : data.plan;
    return {reference:ref,status:str(data.status),environment:this.cfg.environment,amountMinor:BigInt(numeric(data.amount)),currency:str(data.currency),
      providerId:numeric(data.id),paidAt:date(data.paid_at),email:str(customer.email),customerCode:str(customer.customer_code),
      metadata:recordMetadata(data.metadata),authorizationCode:typeof auth.authorization_code==='string'?auth.authorization_code:null,
      reusable:auth.reusable===true,planCode:typeof plan==='string'&&plan.length?plan:null};
  }
  async createCheckout(input: CheckoutInput) {
    if (!['card','bank','bank_transfer','ussd','mobile_money','qr','eft','capitec_pay','apple_pay'].includes(input.method)) throw new ProviderError('Unsupported checkout method');
    const raw = await this.request('/transaction/initialize',{
      reference:reference(input.reference),email:emailAddress(input.email),amount:amount(input.amountMinor),currency:currencyCode(input.currency),channels:[input.method],callback_url:this.cfg.callbackUrl,
      ...(input.metadata && {metadata:JSON.stringify(input.metadata)}),...(input.planCode && {plan:code(input.planCode,'PLN_')}),
    });
    try {
      const data = fields(raw);
      const url = httpsUrl(str(data.authorization_url));
      if (data.reference !== input.reference || url.origin !== this.cfg.checkoutOrigin || url.pathname.length < 2) throw new Error();
      return {reference:input.reference,url:url.href};
    } catch { throw new ProviderError('Checkout response could not be bound to order', true); }
  }
  async verify(ref: string) {
    return this.transaction(await this.request('/transaction/verify/' + encodeURIComponent(reference(ref))),ref);
  }
  handleWebhook(raw: Buffer, signature: string): ProviderWebhook {
    if (!Buffer.isBuffer(raw) || raw.length > 524288 || typeof signature !== 'string' || signature.length > 4096) throw new ProviderError('Invalid webhook signature');
    if (this.cfg.webhookSecret) {
      const fields = signature.split(',').map(part => {
        const at = part.indexOf('=');
        return at < 0 ? ['', ''] : [part.slice(0,at).trim(),part.slice(at+1).trim()];
      });
      const timestamps = fields.filter(([key])=>key==='t');
      if (timestamps.length!==1 || !/^\d{10}$/.test(timestamps[0][1]) || Math.abs(Math.floor(Date.now()/1000)-Number(timestamps[0][1]))>300) throw new ProviderError('Invalid webhook signature');
      const mac = createHmac('sha512',this.cfg.webhookSecret).update(timestamps[0][1]+'.').update(raw).digest();
      const matches = fields.some(([key,value])=>{
        if (key!=='v1') return false;
        const entry=/^whk_[A-Za-z0-9_-]{1,80}:([a-f0-9]{128})$/.exec(value);
        return Boolean(entry&&timingSafeEqual(mac,Buffer.from(entry[1],'hex')));
      });
      if (!matches) throw new ProviderError('Invalid webhook signature');
    } else {
      // Legacy accounts use x-paystack-signature until a dashboard signing secret is configured.
      if (!/^[a-f\d]{128}$/i.test(signature)) throw new ProviderError('Invalid webhook signature');
      const mac = createHmac('sha512',this.cfg.secretKey).update(raw).digest();
      if (!timingSafeEqual(mac,Buffer.from(signature,'hex'))) throw new ProviderError('Invalid webhook signature');
    }
    let event: Fields;
    try { event = fields(JSON.parse(raw.toString('utf8'))); } catch { throw new ProviderError('Malformed webhook'); }
    const eventType = str(event.event);
    if (!/^[a-z][A-Za-z0-9._-]{1,95}$/.test(eventType)) throw new ProviderError('Malformed webhook type');
    const data=fields(event.data);
    if (data.domain != null) this.mode(data.domain);
    // Paystack's envelope has no universal delivery ID. Fulfilment also deduplicates by provider transaction.
    return {eventId:createHash('sha256').update(raw).digest('hex'),eventType,data};
  }
  async refund(input: RefundInput) {
    const raw = await this.request('/refund',{transaction:reference(input.reference),amount:Number(amount(input.amountMinor)),currency:currencyCode(input.currency),
      ...(input.refundReference && {reference:reference(input.refundReference)})});
    try {
      const data=fields(raw);this.mode(data.domain);
      return {id:numeric(data.id),status:str(data.status)};
    } catch {throw new ProviderError('Refund requires reconciliation',true);}
  }
  async fetchRefund(id: string) {
    const data=fields(await this.request('/refund/'+numeric(id)));this.mode(data.domain);
    if(numeric(data.id)!==id) throw new ProviderError('Refund reference mismatch');
    const transaction=typeof data.transaction==='object'?fields(data.transaction).id:data.transaction;
    return {id,status:str(data.status),providerId:numeric(transaction),amountMinor:BigInt(numeric(data.amount)),currency:str(data.currency)};
  }
  async fetchDispute(id: string) {
    const data=fields(await this.request('/dispute/'+numeric(id)));
    const transaction=fields(data.transaction);this.mode(transaction.domain);
    if(numeric(data.id)!==id) throw new ProviderError('Dispute reference mismatch');
    return {id,status:str(data.status),resolution:typeof data.resolution==='string'?data.resolution:null,reference:str(transaction.reference),
      providerId:numeric(transaction.id),amountMinor:BigInt(numeric(transaction.amount)),currency:str(transaction.currency)};
  }
  async verifyPlan(input:{planCode:string; amountMinor:bigint;currency:string;intervalMonths:number}) {
    const plan=fields(await this.request('/plan/'+code(input.planCode,'PLN_')));this.mode(plan.domain);
    const interval:Record<number,string>={1:'monthly',3:'quarterly',12:'annually'};
    if (!interval[input.intervalMonths] || plan.interval!==interval[input.intervalMonths] || plan.plan_code!==input.planCode ||
        plan.currency!==input.currency || BigInt(numeric(plan.amount))!==input.amountMinor || plan.is_deleted===true || plan.is_archived===true || (plan.invoice_limit != null && Number(plan.invoice_limit)>0)) throw new ProviderError('Paystack plan does not match product');
  }
  async fetchSubscription(subscriptionCode:string) {
    const data=fields(await this.request('/subscription/'+code(subscriptionCode,'SUB_')));this.mode(data.domain);
    if(data.subscription_code!==subscriptionCode) throw new ProviderError('Subscription mismatch');
    const customer=fields(data.customer);
    return {code:subscriptionCode,emailToken:str(data.email_token),status:str(data.status),planCode:str(fields(data.plan).plan_code),email:str(customer.email),
      customerCode:str(customer.customer_code),nextPaymentDate:date(data.next_payment_date),createdAt:date(data.createdAt ?? data.created_at)};
  }
  async cancelSubscription(input:{code:string;emailToken?:string}) {
    const token=input.emailToken??(await this.fetchSubscription(input.code)).emailToken;
    await this.request('/subscription/disable',{code:code(input.code,'SUB_'),token:str(token)});
  }
  async deactivateAuthorization(authorization:string){
    const value=code(authorization,'AUTH_');
    const active=async()=>{
      const data=fields(await this.request('/customer/authorization/verify/'+encodeURIComponent(value)));
      if(data.authorization_code!==value||typeof data.active!=='boolean')throw new ProviderError('Authorization status could not be confirmed');
      return data.active;
    };
    if(!await active())return;
    await this.request('/customer/authorization/deactivate',{authorization_code:value});
    if(await active())throw new ProviderError('Authorization remains active');
  }
  async chargeAuthorization(input:Omit<CheckoutInput,'method'|'planCode'>&{authorizationCode:string}) {
    await this.request('/transaction/charge_authorization',{reference:reference(input.reference),email:emailAddress(input.email),amount:amount(input.amountMinor),
      currency:currencyCode(input.currency),authorization_code:code(input.authorizationCode,'AUTH_'),...(input.metadata&&{metadata:JSON.stringify(input.metadata)})});
    try {return await this.verify(input.reference);} catch {throw new ProviderError('Charge requires reconciliation',true);}
  }
}
