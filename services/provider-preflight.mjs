import {billingConfig, billingProviderCredentials, billingProviders} from './billing-domain.mjs';
import {callConfig} from './call-domain.mjs';
import {identityConfig, identityCredentials} from './identity-provider.mjs';
import {mailConfig} from './mail-outbox.mjs';
import {notificationMailConfig} from './notification-mail-store.mjs';
import regions from '../shared/regions.json' with {type:'json'};

const countries = new Set(regions.regions.map(region => region.code));
const hexKey = value => /^[a-f0-9]{64}$/i.test(value || '');
const mailKey = value => /^re_[a-z0-9_-]+$/i.test(value || '');
const enabled = value => value === 'true';
const countryScope = values => values.length > 0 && values.every(code => countries.has(code));

function publicHost(value) {
  const host = value.toLowerCase().replace(/\.$/, '');
  const labels = host.split('.');
  return host.length <= 253 && labels.length > 1 && /^[a-z]/.test(labels.at(-1)) &&
    labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) &&
    !/\.(?:localhost|local|internal|test|example|invalid)$/.test(host) &&
    !/^(?:.*\.)?example\.(?:com|org|net)$/.test(host);
}

function publicHttps(origin) {
  if (!origin) return false;
  const url = new URL(origin);
  return url.protocol === 'https:' && publicHost(url.hostname);
}

function report(id, mode, live, sandbox, offModes, checks) {
  const issues = checks.filter(([, valid]) => !valid).map(([field]) => field);
  const state = issues.length === 0 && live ? 'configured'
    : issues.length === 0 && sandbox ? 'test_only'
      : offModes.includes(mode) ? 'off' : 'incomplete';
  return {id, state, issues};
}

function billingRows(env) {
  const config = billingConfig(env), {mode} = config;
  const shared = [
    ['BILLING_MODE', ['live','test'].includes(mode)],
    ['BILLING_PUBLIC_URL', publicHttps(config.origin)],
    ['BILLING_COUNTRIES', countryScope(config.countries)],
    ['BILLING_ENCRYPTION_KEY', hexKey(config.encryptionKey)],
    ['BILLING_USD_ENABLED', enabled(env.BILLING_USD_ENABLED)],
    ['BILLING_LIVE_ENABLED', mode === 'test' || enabled(env.BILLING_LIVE_ENABLED)],
    ['BILLING_PRICES_APPROVED', mode === 'test' || enabled(env.BILLING_PRICES_APPROVED)],
  ];
  return billingProviders.map(id => {
    const credentials = billingProviderCredentials(id, mode === 'test' ? mode : 'live', env);
    return report(id,mode,mode === 'live' && config.providers[id].ready,
      mode === 'test' && config.providers[id].ready,['off'],[
        ...shared,
        [credentials.keyName, credentials.keyValid],
        [credentials.webhookName, credentials.webhookValid],
      ]);
  });
}

function identityRow(env) {
  const config = identityConfig(env), {mode} = config;
  const credentials = identityCredentials(mode === 'test' ? mode : 'live', env);
  return report('stripe-identity',mode,mode === 'live' && config.ready,mode === 'test' && config.ready,['off'],[
    ['IDENTITY_MODE', ['live','test'].includes(mode)],
    ['IDENTITY_PUBLIC_URL', publicHttps(config.origin)],
    ['IDENTITY_COUNTRIES', countryScope(config.countries)],
    ['IDENTITY_FINGERPRINT_KEY', hexKey(config.fingerprintKey)],
    ['IDENTITY_LIVE_ENABLED', mode === 'test' || enabled(env.IDENTITY_LIVE_ENABLED)],
    ['STRIPE_IDENTITY_SECRET_KEY', credentials.keyValid],
    ['STRIPE_IDENTITY_WEBHOOK_SECRET', credentials.webhookValid],
  ]);
}

function emailRow(env, notification = false) {
  const config = notification ? notificationMailConfig(env) : mailConfig(env);
  const prefix = notification ? 'NOTIFICATION' : 'AUTH';
  const {mode} = config;
  return report(notification ? 'notification-email' : 'account-email',mode,mode === 'resend' && config.ready,false,
    ['disabled','local'],[
      [prefix+'_EMAIL_MODE', mode === 'resend'],
      [prefix+'_PUBLIC_URL', publicHttps(config.origin)],
      [notification ? 'NOTIFICATION_ENCRYPTION_KEY' : 'AUTH_EMAIL_KEY', hexKey(config.key)],
      [prefix+'_EMAIL_FROM', config.from.includes('@') && !/[\r\n]/.test(config.from) && config.from.length<=254],
      [notification ? 'RESEND_NOTIFICATION_KEY' : 'RESEND_API_KEY', mailKey(config.apiKey)],
      ...(notification ? [['NOTIFICATION_LIVE_ENABLED', enabled(env.NOTIFICATION_LIVE_ENABLED)]] : []),
    ]);
}

function relayRow(env) {
  const config = callConfig(env), {mode} = config;
  const appHost = config.origin && new URL(config.origin).hostname.toLowerCase().replace(/\.$/, '');
  const validUrls = config.turnUrlsValid && config.turnUrls.every(url => {
    const host = url.split(':')[1].toLowerCase().replace(/\.$/, '');
    return publicHost(host) && host !== appHost;
  });
  if (mode === 'test' && config.enabled) return report('turn-relay',mode,false,true,[],[]);
  return report('turn-relay',mode,mode === 'live' && config.enabled,false,['off'],[
    ['CALLS_MODE', mode === 'live'],
    ['CALLS_PUBLIC_URL', publicHttps(config.origin)],
    ['CALLS_LIVE_ENABLED', enabled(env.CALLS_LIVE_ENABLED)],
    ['CALLS_TURN_SECRET', config.turnSecret.length >= 48 && config.turnSecret.length <= 256],
    ['CALLS_TURN_URLS', validUrls],
    ['CALLS_TURN_SEPARATE_CONFIRMED', enabled(env.CALLS_TURN_SEPARATE_CONFIRMED)],
    ['CALLS_TURN_VALIDATED', enabled(env.CALLS_TURN_VALIDATED)],
  ]);
}

export const providerIds = [...billingProviders, 'stripe-identity', 'account-email', 'notification-email', 'turn-relay'];
export const coreProviderIds = [...billingProviders, 'stripe-identity', 'account-email'];

const credentialOwners = {
  BILLING_ENCRYPTION_KEY: ['membership'],
  STRIPE_BILLING_SECRET_KEY: ['membership'],
  STRIPE_BILLING_WEBHOOK_SECRET: ['membership'],
  PAYSTACK_BILLING_SECRET_KEY: ['membership'],
  PAYSTACK_BILLING_WEBHOOK_SECRET: ['membership'],
  FLUTTERWAVE_BILLING_SECRET_KEY: ['membership'],
  FLUTTERWAVE_BILLING_WEBHOOK_HASH: ['membership'],
  STRIPE_IDENTITY_SECRET_KEY: ['auth'],
  STRIPE_IDENTITY_WEBHOOK_SECRET: ['auth'],
  IDENTITY_FINGERPRINT_KEY: ['auth'],
  AUTH_EMAIL_KEY: ['auth','auth-mail-worker'],
  RESEND_API_KEY: ['auth','auth-mail-worker'],
  NOTIFICATION_ENCRYPTION_KEY: ['auth'],
  RESEND_NOTIFICATION_KEY: ['auth'],
  CALLS_TURN_SECRET: ['relationships'],
};

function composeChecks(services, env, requireAccountEmail) {
  const issues = [];
  for (const [field, allowed] of Object.entries(credentialOwners)) {
    if (Object.entries(services).some(([name, service]) => !allowed.includes(name) && service.environment?.[field])) {
      issues.push({check:'credential_service_scope', field});
    }
    if (Object.values(services).some(service => service.build?.args?.[field])) {
      issues.push({check:'credential_in_image_build', field});
    }
  }
  if (requireAccountEmail || env.auth.AUTH_EMAIL_MODE === 'resend') {
    const worker = services['auth-mail-worker'];
    if (!worker) {
      issues.push({check:'account_mail_worker_missing'});
    } else {
      const workerEnv = worker.environment ?? {};
      const fields = ['AUTH_EMAIL_MODE','AUTH_EMAIL_KEY','RESEND_API_KEY','AUTH_EMAIL_FROM','AUTH_PUBLIC_URL'];
      if (!fields.every(field => env.auth[field] === workerEnv[field])) {
        issues.push({check:'account_mail_worker_configuration_differs'});
      }
      const authVolume = services.auth?.volumes?.find(volume => volume.target === '/data');
      const workerVolume = worker.volumes?.find(volume => volume.target === '/data');
      if (workerEnv.AUTH_DB_PATH !== env.auth.DB_PATH || !authVolume?.source ||
          authVolume.source !== workerVolume?.source || workerVolume.read_only) {
        issues.push({check:'account_mail_worker_database_differs'});
      }
    }
  }
  return issues;
}

export function providerPreflight({env = {}, services, required = providerIds, coreStage, httpsEdge = false} = {}) {
  const envs = services
    ? Object.fromEntries(['membership','auth','relationships'].map(name => [name,services[name]?.environment ?? {}]))
    : {membership:env,auth:env,relationships:env};
  const providers = [
    ...billingRows(envs.membership),identityRow(envs.auth),emailRow(envs.auth),
    emailRow(envs.auth,true),relayRow(envs.relationships),
  ].map(row => ({...row,required:required.includes(row.id)}));
  const wiringIssues = services ? composeChecks(services,envs,required.includes('account-email')) : [];
  const auth=envs.auth;
  if (coreStage) {
    const mailOrigin = mailConfig(auth).origin;
    for (const [field,origin] of [
      ['IDENTITY_PUBLIC_URL',identityConfig(auth).origin],
      ['BILLING_PUBLIC_URL',billingConfig(envs.membership).origin],
    ]) {
      if (mailOrigin && origin && origin !== mailOrigin) wiringIssues.push({check:'core_public_origin_differs',field});
    }
    if (services && services.web?.build?.args?.SOLACE_RELEASE !== 'core') {
      wiringIssues.push({check:'core_web_build_required',field:'SOLACE_RELEASE'});
    }
    if (httpsEdge) {
      const host=services?.['https-edge']?.environment?.SOLACE_HOST;
      if (typeof host!=='string' || !publicHost(host) || 'https://'+host!==mailOrigin) {
        wiringIssues.push({check:'core_https_host_must_match_app_origin',field:'SOLACE_HOST'});
      }
      if (Object.entries(services ?? {}).some(([name,service])=>name!=='https-edge' && service.ports?.length)) {
        wiringIssues.push({check:'core_public_ports_must_use_https_edge'});
      }
      const keyOwners = {
        auth:['MFA_ENCRYPTION_KEY','PRIVACY_EXPORT_KEY','NOTIFICATION_ENCRYPTION_KEY'],
        profiles:['MEDIA_ENCRYPTION_KEY'],
        relationships:['CHAT_PHOTO_ENCRYPTION_KEY','VOICE_ENCRYPTION_KEY'],
      };
      for (const [name,fields] of Object.entries(keyOwners)) {
        for (const field of fields) {
          if (!hexKey(services?.[name]?.environment?.[field])) wiringIssues.push({check:'core_key_required',field});
        }
      }
      const signingKey=auth.TOKEN_SECRET;
      if (typeof signingKey!=='string' || signingKey.length<48) {
        wiringIssues.push({check:'core_key_required',field:'TOKEN_SECRET'});
      } else if (Object.values(services ?? {}).some(service =>
        service.environment?.TOKEN_SECRET !== undefined && service.environment.TOKEN_SECRET !== signingKey)) {
        wiringIssues.push({check:'core_signing_key_differs',field:'TOKEN_SECRET'});
      }
    }
  }
  if (auth.AUTH_EMAIL_MODE==='resend' && auth.NOTIFICATION_EMAIL_MODE==='resend') {
    for (const [accountKey,notificationKey] of [
      ['AUTH_EMAIL_KEY','NOTIFICATION_ENCRYPTION_KEY'], ['RESEND_API_KEY','RESEND_NOTIFICATION_KEY'],
    ]) {
      if (auth[accountKey] && auth[accountKey]===auth[notificationKey]) {
        const row=providers.find(provider=>provider.id==='notification-email');
        row.issues.push(notificationKey);
        row.state='incomplete';
      }
    }
  }
  function meetsStage(row) {
    if (!row.required) return true;
    if (coreStage === 'sandbox' && row.id !== 'account-email') return row.state === 'test_only';
    return row.state === 'configured';
  }
  return {
    check: 'configuration_only',
    ...(coreStage ? {release:'core', stage:coreStage} : {}),
    ok: providers.every(meetsStage) && wiringIssues.length === 0,
    wiring: {state: services ? (wiringIssues.length ? 'incomplete' : 'checked') : 'not_checked', issues: wiringIssues},
    providers,
  };
}
