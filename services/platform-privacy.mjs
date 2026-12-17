import {isIP} from 'node:net';
// The additive PostgreSQL platform joins account export and erasure as the "platform" participant
// when PLATFORM_PRIVACY_URL is configured. Configure it before members can create platform data.
export const platformExportDatasets=['verificationStatus','verificationChecks','contactVerifications','phoneVerification','identityDocuments','consents','paymentOrders','paymentAdjustments','memberships','billingPeriods','credits','storePurchases','savedPaymentAuthorizations','transferAccounts','billingReminders','pushDevices','blocks','visibilityRestrictions','accountReviews','staffRoles'];
export function platformPrivacyOrigin(value=process.env.PLATFORM_PRIVACY_URL){
 if(!value)return null;
 const u=new URL(value),loopback=['localhost','127.0.0.1','[::1]'].includes(u.hostname),privateService=!isIP(u.hostname)&&/^[a-z][a-z0-9-]{0,62}$/.test(u.hostname);
 if(u.username||u.password||u.pathname!=='/'||u.search||u.hash||!(u.protocol==='https:'||u.protocol==='http:'&&(loopback||privateService)))throw Error('PLATFORM_PRIVACY_URL must be an HTTPS origin or a private-network service origin');
 return u.origin;
}
export const withPlatform=origins=>{const origin=platformPrivacyOrigin();return origin?{...origins,platform:origin}:origins;};
