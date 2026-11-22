import {useState} from 'react';
import {BookOpen, Search} from 'lucide-react';
import {useLocale} from './i18n';

const articles = [
  {id:'sign-in', category:'account', title:'Recover access to your account', keywords:'sign in password email code login',
    body:'Open Sign in and choose Forgot your password. After setting a new password, sign in again and use your authenticator if it is enabled. Never put a password or one-time code in a support request.'},
  {id:'profile', category:'account', title:'Choose what appears on your profile', keywords:'profile hide visibility allergy photo',
    body:'Open My account and edit your profile. Each shareable field has its own visibility choice. Use discovery privacy to hide your profile from new discovery.'},
  {id:'report', category:'safety', title:'Report or block a member', keywords:'report harassment fraud scam block unsafe',
    body:'Open the conversation or Safety controls to report or block a member. You can follow a submitted report from Safety. Contact your local emergency services if you are in immediate danger.'},
  {id:'location', category:'safety', title:'Review or remove your saved location', keywords:'privacy gps location area network',
    body:'Open My account, Privacy & data, then Location privacy. Select Remove saved area to clear it before it expires. Browser permissions are managed in your browser settings.'},
  {id:'billing', category:'billing', title:'Check a membership or renewal', keywords:'payment billing card dollar subscription cancel',
    body:'Open My account and Billing to see your current membership and renewal controls. Checkout totals use USD. The local currency display is an estimate.'},
  {id:'invite', category:'account', title:'Track an invite reward', keywords:'credit points referral invite 80 reward',
    body:'Open Invite rewards to see who joined with your code and whether their core profile reached 80%. Each qualifying account awards one credit entry.'},
  {id:'conversation', category:'technical', title:'Find an archived conversation', keywords:'messages chat archive favorite inbox',
    body:'Open Messages and select Archived. You can open the conversation and restore it to Inbox. A new incoming message also brings it back.'},
  {id:'places', category:'other', title:'Read a venue listing or check availability', keywords:'booking place venue hotel demo',
    body:'Open Places and choose a city or experience. Each venue card identifies the listing type. Open the card to see the availability or reservation options for that venue.'},
];

export function SupportKnowledge({onContact}: {onContact: (category: string, subject: string) => void}) {
  const {t,settings} = useLocale();
  const [query,setQuery] = useState('');
  const term = query.trim().toLocaleLowerCase(settings.locale);
  const matches = articles.filter(article =>
    [t(article.title), article.title, t(article.body), article.keywords].some(text => text.toLocaleLowerCase(settings.locale).includes(term)),
  );
  return <details className="account-panel support-knowledge">
    <summary><BookOpen size={17} aria-hidden="true"/> {t('Search the help center')}</summary>
    <label>{t('Find an answer')}<input type="search" maxLength={100} value={query}
      placeholder={t('Search accounts, safety, billing and more')} onChange={event=>setQuery(event.target.value)}/></label>
    {matches.length === 0 && <p role="status" className="form-caption">{t('No help articles match your search.')}</p>}
    {matches.map(article => <details key={article.id}>
      <summary>{t(article.title)}</summary>
      <p>{t(article.body)}</p>
      <button className="outline-button" type="button" onClick={()=>onContact(article.category,t(article.title))}>
        {t('Ask Support about this')}
      </button>
    </details>)}
    {matches.length === 0 && <button type="button" className="outline-button" onClick={()=>onContact('other','')}>
      <Search size={15}/>{t('Open a support request')}
    </button>}
  </details>;
}
