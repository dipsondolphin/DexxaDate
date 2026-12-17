import { Body, Controller, Get, HttpCode, HttpException, Injectable, Post, Req } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { createCipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { Database } from './database';
import { trustedServiceUrl } from './service-url';

// The new PostgreSQL platform takes part in the existing account export and erasure workflow as the
// "platform" participant. The account service remains the only authority that starts, permits and
// completes a job; this service never accepts a member session here.
export const PRIVACY_SERVICE = 'platform';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STORE_LIMIT = 16 * 1024 * 1024, LINE_LIMIT = 128 * 1024, PAGE_BYTES = 65536, PAGE_LINES = 100, MAX_PAGES = 4096;
export const accountFingerprint = (account: string) => createHash('sha256').update('solace-account-erasure-v1:' + account).digest('hex');
const pageAAD = (job: string, page: number) => `solace-export-v2|${job}|${PRIVACY_SERVICE}|${page}`;

// Fixed projections: no provider tokens, digests, encrypted payloads, staff notes or other members' submissions.
export const exportDatasets: Record<string, string> = {
  verificationStatus: `SELECT tier::text, outcome::text, environment::text, decided_at, expires_at, updated_at
    FROM member_verification WHERE member_id=$1::uuid ORDER BY tier`,
  verificationChecks: `SELECT id, tier::text, check_type::text, provider::text, country, document_type, score_band::text,
    outcome::text, environment::text, created_at, decided_at, expires_at FROM verification_checks WHERE member_id=$1::uuid ORDER BY created_at, id`,
  contactVerifications: `SELECT id, channel::text, provider::text, attempts, issued_at, expires_at, used_at, invalidated_at
    FROM contact_challenges WHERE member_id=$1::uuid ORDER BY issued_at, id`,
  phoneVerification: `SELECT verified_at FROM member_phone_proofs WHERE member_id=$1::uuid`,
  identityDocuments: `SELECT country, document_type, verified_at FROM identity_document_proofs WHERE member_id=$1::uuid ORDER BY verified_at`,
  consents: `SELECT purpose::text, notice_version, granted_at, withdrawn_at FROM consent_receipts WHERE member_id=$1::uuid ORDER BY granted_at, id`,
  paymentOrders: `SELECT o.id, o.environment::text, p.sku, o.amount_minor::text AS amount_minor, o.currency, o.status::text, o.method, o.created_at
    FROM payment_orders o JOIN price_catalog p ON p.id=o.price_id WHERE o.member_id=$1::uuid ORDER BY o.created_at, o.id`,
  paymentAdjustments: `SELECT a.id, a.order_id, a.kind::text, a.amount_minor::text AS amount_minor, a.currency, a.status, a.recorded_at
    FROM billing_adjustments a JOIN payment_orders o ON o.id=a.order_id WHERE o.member_id=$1::uuid ORDER BY a.recorded_at, a.id`,
  memberships: `SELECT id, sku, environment::text, source::text, state::text, period_start, period_end, grace_until, auto_renews
    FROM entitlements WHERE member_id=$1::uuid ORDER BY period_start NULLS FIRST, id`,
  billingPeriods: `SELECT c.entitlement_id, c.cycle_start, c.cycle_end, c.status, c.amount_minor::text AS amount_minor, c.currency
    FROM billing_cycles c JOIN entitlements e ON e.id=c.entitlement_id WHERE e.member_id=$1::uuid ORDER BY c.cycle_start, c.id`,
  credits: `SELECT credit_kind::text, delta::text AS delta, reason, source::text, environment::text, recorded_at
    FROM credit_ledger WHERE member_id=$1::uuid ORDER BY recorded_at, id`,
  storePurchases: `SELECT sku, source::text, state, environment::text, purchased_at, expires_at FROM store_purchases WHERE member_id=$1::uuid ORDER BY purchased_at, id`,
  savedPaymentAuthorizations: `SELECT id, source::text, environment::text, consented_at, revoked_at FROM billing_authorizations WHERE member_id=$1::uuid ORDER BY consented_at, id`,
  transferAccounts: `SELECT source::text, environment::text, disabled_at FROM virtual_accounts WHERE member_id=$1::uuid ORDER BY id`,
  billingReminders: `SELECT channel, message_type, due_at, delivered_at, cancelled_at FROM billing_reminders WHERE member_id=$1::uuid ORDER BY due_at, id`,
  pushDevices: `SELECT environment::text, consented_at, revoked_at FROM billing_push_devices WHERE member_id=$1::uuid ORDER BY consented_at, id`,
  blocks: `SELECT blocked_id, created_at FROM member_blocks WHERE blocker_id=$1::uuid ORDER BY created_at`,
  visibilityRestrictions: `SELECT starts_at, ends_at, lifted_at FROM visibility_restrictions WHERE member_id=$1::uuid ORDER BY starts_at, id`,
  accountReviews: `SELECT kind::text, status::text, created_at, closed_at FROM trust_review_cases WHERE member_id=$1::uuid ORDER BY created_at, id`,
  staffRoles: `SELECT role::text, granted_at, revoked_at FROM staff_role_assignments WHERE member_id=$1::uuid ORDER BY granted_at, id`,
};

type Claims = { sub: string; scope?: string; account?: string; job?: string; lease?: string; exp: number };
export class PrivacyError extends HttpException {
  constructor(status: number, code: string) { super({ error: code }, status); }
}
function plain(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  return value;
}
function seal(value: Buffer, key: string, aad: string) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv);
  cipher.setAAD(Buffer.from(aad));
  return Buffer.concat([iv, cipher.update(value), cipher.final(), cipher.getAuthTag()]);
}

@Injectable()
export class PrivacyParticipant {
  constructor(private db: Database) {}

  private secret() {
    const value = process.env.TOKEN_SECRET ?? '';
    if (value.length < 48) throw new PrivacyError(503, 'participant_unavailable');
    return value;
  }
  sign(data: Record<string, unknown>) {
    const body = Buffer.from(JSON.stringify({ ...data, exp: Math.floor(Date.now() / 1000) + 60 })).toString('base64url');
    return body + '.' + createHmac('sha256', this.secret()).update(body).digest('base64url');
  }
  verify(header: string | undefined): Claims {
    const token = /^Bearer ([A-Za-z0-9_-]{1,4096}\.[A-Za-z0-9_-]{43})$/.exec(header ?? '')?.[1];
    if (!token) throw new PrivacyError(403, 'Account service authorization required');
    const [body, signature] = token.split('.');
    const expected = createHmac('sha256', this.secret()).update(body).digest(), actual = Buffer.from(signature, 'base64url');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new PrivacyError(403, 'Account service authorization required');
    let claims: Claims;
    try { claims = JSON.parse(Buffer.from(body, 'base64url').toString()); } catch { throw new PrivacyError(403, 'Account service authorization required'); }
    if (!claims || typeof claims.sub !== 'string' || !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000)
      throw new PrivacyError(403, 'Account service authorization required');
    if (typeof claims.account !== 'string' || !uuid.test(claims.account)) throw new PrivacyError(403, 'Account-bound authorization required');
    return claims;
  }
  // The account service confirms that this exact job, lease and account are current for this participant.
  private async permit(path: '/internal/exports/permit' | '/internal/privacy/permit', scope: string, claims: Claims) {
    let origin: URL;
    try { origin = trustedServiceUrl(process.env.PRIVACY_AUTH_URL ?? ''); } catch { throw new PrivacyError(503, 'participant_unavailable'); }
    let response: Response;
    try {
      response = await fetch(new URL(path, origin), {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(1500),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + this.sign({ sub: PRIVACY_SERVICE + '-service', scope }) },
        body: JSON.stringify({ job: claims.job, lease: claims.lease, account: claims.account, service: PRIVACY_SERVICE }),
      });
    } catch { throw new PrivacyError(503, 'Privacy authority unavailable'); }
    if (!response.ok) { await response.body?.cancel(); throw new PrivacyError(response.status === 403 ? 403 : 503, 'No current privacy permit'); }
    return response.json().catch(() => { throw new PrivacyError(503, 'Privacy authority unavailable'); }) as Promise<{ expiresAt?: number }>;
  }

  private async rows(tx: Prisma.TransactionClient, account: string) {
    const out: Array<[string, Record<string, unknown>[]]> = [];
    for (const [name, sql] of Object.entries(exportDatasets)) {
      const result = await tx.$queryRawUnsafe<Record<string, unknown>[]>(sql, account);
      out.push([name, result.map(row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, plain(v)])))]);
    }
    return out;
  }

  // Bounded synchronous export used by the account service's immediate download.
  async immediate(header: string | undefined) {
    const claims = this.verify(header);
    if (claims.sub !== 'privacy-service' || claims.scope !== 'privacy-export') throw new PrivacyError(403, 'Account service authorization required');
    const datasets = Object.fromEntries(await this.db.$transaction(tx => this.rows(tx, claims.account!), { isolationLevel: 'RepeatableRead' }));
    if (Buffer.byteLength(JSON.stringify(datasets)) > 4 * 1024 * 1024) throw new PrivacyError(409, 'export_too_large');
    return { service: PRIVACY_SERVICE, account: claims.account, complete: true, datasets };
  }

  // Background export: one immutable snapshot per job, sealed in pages with the job's key.
  async snapshot(header: string | undefined, body: unknown) {
    const claims = this.verify(header);
    if (claims.sub !== 'export-coordinator' || claims.scope !== 'export-snapshot' || typeof claims.job !== 'string' || !uuid.test(claims.job) || typeof claims.lease !== 'string')
      throw new PrivacyError(403, 'Active export permit required');
    const b = body as { key?: unknown; page?: unknown };
    if (typeof b?.key !== 'string' || !/^[a-f0-9]{64}$/.test(b.key) || !Number.isSafeInteger(b.page) || (b.page as number) < 0)
      throw new PrivacyError(400, 'Invalid snapshot request');
    const permit = await this.permit('/internal/exports/permit', 'export-participant', claims);
    if (!Number.isSafeInteger(permit.expiresAt)) throw new PrivacyError(503, 'Privacy authority unavailable');
    const account = claims.account!, job = claims.job, key = b.key, index = b.page as number;
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'privacy-export:' + job}, 0))::text`;
      await tx.$executeRaw`DELETE FROM privacy_export_snapshots WHERE expires_at <= ${BigInt(Date.now())}`;
      const existing = await tx.privacyExportSnapshot.findUnique({ where: { job } });
      let summary: Record<string, unknown>;
      if (existing) {
        if (existing.account !== account) throw new PrivacyError(403, 'Snapshot owner mismatch');
        summary = existing.summary as Record<string, unknown>;
      } else {
        const datasets: Record<string, number> = {}, pages: { payload: Buffer; hash: string; bytes: number; records: number }[] = [];
        let lines: string[] = [], size = 0, bytes = 0, records = 0;
        const flush = () => {
          if (!lines.length) return;
          const raw = Buffer.from(lines.join(''));
          pages.push({ payload: seal(gzipSync(raw), key, pageAAD(job, pages.length)), hash: createHash('sha256').update(raw).digest('hex'), bytes: raw.length, records: lines.length });
          lines = []; size = 0;
        };
        for (const [dataset, items] of await this.rows(tx, account)) {
          datasets[dataset] = 0;
          for (const data of items) {
            const line = JSON.stringify({ type: 'record', service: PRIVACY_SERVICE, dataset, data }) + '\n', n = Buffer.byteLength(line);
            if (n > LINE_LIMIT || bytes + n > STORE_LIMIT) throw new PrivacyError(413, 'This store exceeds the export safety limit. Contact support for a managed export.');
            if (size + n > PAGE_BYTES || lines.length >= PAGE_LINES) flush();
            lines.push(line); size += n; bytes += n; records++; datasets[dataset]++;
          }
        }
        flush();
        if (pages.length > MAX_PAGES) throw new PrivacyError(413, 'This store exceeds the export safety limit. Contact support for a managed export.');
        summary = { service: PRIVACY_SERVICE, account, job, snapshotAt: new Date().toISOString(), expiresAt: permit.expiresAt, datasets, pages: pages.length, bytes, records };
        await tx.privacyExportSnapshot.create({ data: { job, account, expiresAt: BigInt(permit.expiresAt!), summary: summary as Prisma.InputJsonValue } });
        if (pages.length) await tx.privacyExportPage.createMany({ data: pages.map((p, page) => ({ job, page, hash: p.hash, bytes: p.bytes, records: p.records, payload: new Uint8Array(p.payload) })) });
      }
      const row = await tx.privacyExportPage.findUnique({ where: { job_page: { job, page: index } } });
      return { summary, page: row ? { index, hash: row.hash, bytes: row.bytes, records: row.records, payload: Buffer.from(row.payload).toString('base64') } : null };
    }, { isolationLevel: 'RepeatableRead', timeout: 30000 });
  }

  // Readiness blocks erasure while it would leave a member being charged, mid-payment or under open review.
  private async readiness(tx: Prisma.TransactionClient | Database, account: string): Promise<{ ready: boolean; reason?: string }> {
    const [openCase] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM trust_review_cases WHERE member_id=${account}::uuid AND status IN ('OPEN','ASSIGNED')`;
    if (openCase.n) return { ready: false, reason: 'unresolved_safety_cases' };
    const [renewing] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM entitlements
      WHERE member_id=${account}::uuid AND auto_renews AND state IN ('PENDING','ACTIVE','GRACE','SUSPENDED')`;
    if (renewing.n) return { ready: false, reason: 'active_subscription' };
    const [paying] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM payment_attempts a JOIN payment_orders o ON o.id=a.order_id
      WHERE o.member_id=${account}::uuid AND a.state IN ('STARTED','READY','UNKNOWN') AND a.created_at > now() - interval '48 hours'`;
    if (paying.n) return { ready: false, reason: 'payment_in_progress' };
    return { ready: true };
  }

  async check(header: string | undefined) {
    const claims = this.verify(header);
    if (claims.sub !== 'privacy-coordinator' || claims.scope !== 'privacy-erasure-check') throw new PrivacyError(403, 'Erasure coordinator required');
    return { service: PRIVACY_SERVICE, ...(await this.readiness(this.db, claims.account!)) };
  }

  async erase(header: string | undefined) {
    const claims = this.verify(header);
    if (claims.sub !== 'privacy-coordinator' || claims.scope !== 'privacy-erasure' || typeof claims.job !== 'string' || !uuid.test(claims.job) || typeof claims.lease !== 'string')
      throw new PrivacyError(403, 'Account-bound erasure permit required');
    await this.permit('/internal/privacy/permit', 'erasure-participant', claims);
    const account = claims.account!, job = claims.job, hash = accountFingerprint(account);
    const prior = await this.db.privacyErasureFence.findUnique({ where: { accountHash: hash } });
    if (prior) {
      if (prior.jobId !== job) throw new PrivacyError(409, 'participant_conflict');
      return { service: PRIVACY_SERVICE, job, accountHash: hash, erased: true, erasedAt: prior.erasedAt.toISOString(), replayed: true };
    }
    // Vendor-held verification media must be purged by the trust worker before the receipt is issued.
    const pending = await this.db.$executeRaw`UPDATE verification_resources SET purge_after=now()
      WHERE deleted_at IS NULL AND check_id IN (SELECT id FROM verification_checks WHERE member_id=${account}::uuid)`;
    if (pending) throw new PrivacyError(503, 'vendor_cleanup_pending');
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'trust-member:' + account}, 0))::text`;
      const ready = await this.readiness(tx, account);
      if (!ready.ready) throw new PrivacyError(409, ready.reason!);
      const [remaining] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM verification_resources
        WHERE deleted_at IS NULL AND check_id IN (SELECT id FROM verification_checks WHERE member_id=${account}::uuid)`;
      if (remaining.n) throw new PrivacyError(503, 'vendor_cleanup_pending');
      // Pseudonym: the erasure job ID. Retained financial and audit rows can no longer be linked to the account.
      await tx.$queryRaw`SELECT set_config('solace.privacy_erasure','on',true), set_config('solace.privacy_pseudonym',${job},true)`;
      const a = account;
      await tx.$executeRaw`DELETE FROM privacy_export_snapshots WHERE account=${a}::uuid`;
      for (const table of ['contact_challenges', 'consent_receipts', 'member_phone_proofs', 'identity_document_proofs', 'trust_risk_signals',
        'billing_push_devices', 'store_customers', 'member_verification', 'billing_reminders'])
        await tx.$executeRawUnsafe(`DELETE FROM ${table} WHERE member_id=$1::uuid`, a);
      await tx.$executeRaw`DELETE FROM member_blocks WHERE blocker_id=${a}::uuid OR blocked_id=${a}::uuid`;
      await tx.$executeRaw`UPDATE entitlements SET authorization_id=NULL WHERE authorization_id IN (SELECT id FROM billing_authorizations WHERE member_id=${a}::uuid)`;
      await tx.$executeRaw`DELETE FROM billing_authorizations WHERE member_id=${a}::uuid`;
      await tx.$executeRaw`DELETE FROM virtual_accounts WHERE member_id=${a}::uuid`;
      await tx.$executeRaw`UPDATE payment_attempts SET checkout_cipher=NULL WHERE order_id IN (SELECT id FROM payment_orders WHERE member_id=${a}::uuid)`;
      await tx.$executeRaw`UPDATE payment_orders SET member_id=${job}::uuid, email_cipher=NULL WHERE member_id=${a}::uuid`;
      await tx.$executeRaw`UPDATE entitlements SET member_id=${job}::uuid, customer_code=NULL, auto_renews=false WHERE member_id=${a}::uuid`;
      await tx.$executeRaw`UPDATE store_purchases SET member_id=${job}::uuid WHERE member_id=${a}::uuid`;
      await tx.$executeRaw`UPDATE credit_ledger SET member_id=${job}::uuid WHERE member_id=${a}::uuid`;
      await tx.$executeRaw`UPDATE verification_checks SET member_id=${job}::uuid, provider_reference=NULL, country=NULL, document_type=NULL,
        profile_photo_ids='{}', processing_token=NULL, processing_until=NULL WHERE member_id=${a}::uuid`;
      await tx.$executeRaw`UPDATE staff_role_assignments SET revoked_at=coalesce(revoked_at, now()) WHERE member_id=${a}::uuid`;
      await tx.$executeRaw`UPDATE staff_role_assignments SET member_id=CASE WHEN member_id=${a}::uuid THEN ${job}::uuid ELSE member_id END,
        granted_by=CASE WHEN granted_by=${a}::uuid THEN ${job}::uuid ELSE granted_by END WHERE member_id=${a}::uuid OR granted_by=${a}::uuid`;
      await tx.$executeRaw`UPDATE trust_review_cases SET member_id=CASE WHEN member_id=${a}::uuid THEN ${job}::uuid ELSE member_id END,
        reporter_id=CASE WHEN reporter_id=${a}::uuid THEN NULL ELSE reporter_id END, assigned_to=CASE WHEN assigned_to=${a}::uuid THEN NULL ELSE assigned_to END
        WHERE member_id=${a}::uuid OR reporter_id=${a}::uuid OR assigned_to=${a}::uuid`;
      await tx.$executeRaw`UPDATE visibility_restrictions SET member_id=CASE WHEN member_id=${a}::uuid THEN ${job}::uuid ELSE member_id END,
        created_by=CASE WHEN created_by=${a}::uuid THEN ${job}::uuid ELSE created_by END WHERE member_id=${a}::uuid OR created_by=${a}::uuid`;
      await tx.$executeRaw`UPDATE webhook_replays SET actor_id=${job}::uuid WHERE actor_id=${a}::uuid`;
      await tx.$executeRaw`UPDATE verification_erasures SET member_id=${job}::uuid, reviewed_by=CASE WHEN reviewed_by=${a}::uuid THEN NULL ELSE reviewed_by END
        WHERE member_id=${a}::uuid OR reviewed_by=${a}::uuid`;
      await tx.$executeRaw`UPDATE audit_log SET actor_id=CASE WHEN actor_id=${a}::uuid THEN ${job}::uuid ELSE actor_id END,
        target_id=CASE WHEN target_id=${a}::uuid THEN ${job}::uuid ELSE target_id END WHERE actor_id=${a}::uuid OR target_id=${a}::uuid`;
      const erasure = await tx.verificationErasure.create({ data: { memberId: job, state: 'COMPLETED', finishedAt: new Date() } });
      await tx.verificationErasureReceipt.create({ data: { erasureId: erasure.id, scope: PRIVACY_SERVICE } });
      const fence = await tx.privacyErasureFence.create({ data: { accountHash: hash, jobId: job } });
      return { service: PRIVACY_SERVICE, job, accountHash: hash, erased: true, erasedAt: fence.erasedAt.toISOString(), replayed: false };
    }, { timeout: 30000 });
  }
}

@SkipThrottle()
@Controller('internal')
export class PrivacyController {
  constructor(private privacy: PrivacyParticipant) {}
  @Get('privacy-export') immediate(@Req() req: { headers: { authorization?: string } }) { return this.privacy.immediate(req.headers.authorization); }
  @Post('privacy-export/snapshot') @HttpCode(200)
  snapshot(@Req() req: { headers: { authorization?: string } }, @Body() body: unknown) { return this.privacy.snapshot(req.headers.authorization, body); }
  @Post('privacy-erasure/check') @HttpCode(200)
  check(@Req() req: { headers: { authorization?: string } }) { return this.privacy.check(req.headers.authorization); }
  @Post('privacy-erasure/erase') @HttpCode(200)
  erase(@Req() req: { headers: { authorization?: string } }) { return this.privacy.erase(req.headers.authorization); }
}
