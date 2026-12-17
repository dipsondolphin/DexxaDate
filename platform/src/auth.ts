import { CanActivate, ExecutionContext, ForbiddenException, Injectable,
  ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { Request } from 'express';
import { z } from 'zod';
import { Database } from './database';
import { trustedServiceUrl } from './service-url';

const session = z.object({
  sub: z.uuid(),
  exp: z.number().int(),
  mfaMethod: z.string().nullable().optional(),
  mfaEnabled: z.boolean(),
});

@Injectable()
export class SessionAuthority {
  private readonly url: URL;
  private readonly signingKey: string;

  constructor() {
    this.url = trustedServiceUrl(process.env.PRICING_SESSION_URL ?? '');
    this.signingKey = process.env.TOKEN_SECRET ?? '';
    if (this.signingKey.length < 48) throw new Error('A session signing secret of at least 48 characters is required.');
  }

  async member(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request & { actorId: string }>();
    const token = /^Bearer ([^\s,]{1,8192})$/i.exec(request.headers.authorization ?? '')?.[1];
    if (!token) throw new UnauthorizedException();

    const grant = Buffer.from(JSON.stringify({
      sub: 'session-validator', scope: 'session-check', exp: Math.floor(Date.now() / 1000) + 30,
    })).toString('base64url');
    const signature = createHmac('sha256', this.signingKey).update(grant).digest('base64url');
    let response: Response;
    try {
      response = await fetch(this.url, {
        method: 'POST', headers: {Authorization: 'Bearer ' + grant + '.' + signature, 'Content-Type': 'application/json'},
        body: JSON.stringify({token}), redirect: 'error', signal: AbortSignal.timeout(2500),
      });
    } catch {
      throw new ServiceUnavailableException('Session verification unavailable');
    }
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 401) throw new UnauthorizedException();
      throw new ServiceUnavailableException('Session verification unavailable');
    }
    const verified = session.safeParse(await response.json().catch(() => null));
    if (!verified.success) throw new ServiceUnavailableException('Session verification unavailable');
    const {sub, exp, mfaEnabled, mfaMethod} = verified.data;
    if (exp <= Date.now() / 1000) throw new UnauthorizedException();
    request.actorId = sub;
    return {sub, mfaEnabled, mfaMethod};
  }
}

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly auth: SessionAuthority) {}
  async canActivate(context: ExecutionContext) {
    await this.auth.member(context);
    return true;
  }
}

@Injectable()
export class PricingGuard implements CanActivate {
  constructor(private readonly auth: SessionAuthority, private readonly db: Database) {}
  async canActivate(context: ExecutionContext) {
    const {sub, mfaEnabled, mfaMethod} = await this.auth.member(context);
    if (!mfaEnabled || mfaMethod !== 'totp') throw new ForbiddenException();
    const role = await this.db.staffRoleAssignment.findFirst({
      where: {memberId: sub, role: {in: ['FINANCE_ADMIN', 'GLOBAL_ADMIN']}, revokedAt: null}, select: {id: true},
    });
    if (!role) throw new ForbiddenException();
    return true;
  }
}
