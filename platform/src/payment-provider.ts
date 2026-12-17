export type BillingEnvironment = 'SANDBOX' | 'LIVE';
export interface CheckoutInput {
  reference: string;
  email: string;
  amountMinor: bigint;
  currency: string;
  method: string;
  planCode?: string;
  metadata?: Record<string, string>;
}
export interface VerifiedTransaction {
  managedSubscription?: ManagedSubscription;
  reference: string;
  status: string;
  environment: BillingEnvironment;
  amountMinor: bigint;
  currency: string;
  providerId: string;
  paidAt: Date | null;
  email: string;
  customerCode: string;
  metadata: Record<string, unknown>;
  authorizationCode: string | null;
  reusable: boolean;
  planCode: string | null;
}
export interface ManagedSubscription {
  id:string; customerCode:string; planCode:string; environment:BillingEnvironment;
  status:string; periodStart:Date; periodEnd:Date; autoRenews:boolean;
}
export interface ProviderWebhook {
  eventId: string;
  eventType: string;
  data: Record<string, unknown>;
}
export interface RefundInput {
  reference: string;
  amountMinor: bigint;
  currency: string;
  refundReference?: string;
}
export interface PaymentProvider {
  readonly recurringStrategy?: 'provider-plan' | 'merchant-token' | 'provider-managed';
  managedSubscription?(id:string):Promise<ManagedSubscription>;
  readonly source: import('@prisma/client').PurchaseSource;
  verifyPlan(input:{planCode:string;amountMinor:bigint;currency:string;intervalMonths:number}):Promise<void>;
  fetchSubscription(code:string):Promise<{code:string;emailToken:string;status:string;planCode:string;email:string;customerCode:string;nextPaymentDate:Date|null;createdAt:Date|null}>;
  fetchRefund(id:string):Promise<{id:string;status:string;providerId:string;amountMinor:bigint;currency:string}>;
  fetchDispute(id:string):Promise<{id:string;status:string;providerId:string;amountMinor:bigint;currency:string;resolution:string|null}>;
  createCheckout(input: CheckoutInput): Promise<{reference: string; url: string; providerReference?:string}>;
  verify(reference: string): Promise<VerifiedTransaction>;
  handleWebhook(raw: Buffer, signature: string): ProviderWebhook;
  refund(input: RefundInput): Promise<{id: string; status: string}>;
  cancelSubscription(input: {code: string; emailToken?: string}): Promise<void>;
  renewalStopped?(reference: string,customer: string): Promise<boolean>;
  deactivateAuthorization?(code: string): Promise<void>;
  chargeAuthorization(input: Omit<CheckoutInput, 'method' | 'planCode'> & {authorizationCode: string}): Promise<VerifiedTransaction>;
}
export class ProviderError extends Error {
  constructor(message: string, readonly ambiguous = false, readonly retryable = false) {
    super(message);
    this.name = 'ProviderError';
  }
}
