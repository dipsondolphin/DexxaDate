import { useState } from 'react';
import { Compass, Heart, MessageCircle, Sparkles, UserRound } from 'lucide-react';
import { AccountWorkspace } from './AccountWorkspace';
import { LocalePicker } from './GlobalPreferences';
import { T } from './i18n';
import { NetworkStatus } from './NetworkStatus';
import { NotificationBell } from './Notifications';
import './core-release.css';

const navigation = [
    { id: 'discover', label: 'Discover', shortLabel: 'Discover', icon: Compass },
    { id: 'connections', label: 'Your connections', shortLabel: 'Connections', icon: Heart },
    { id: 'messages', label: 'Messages', shortLabel: 'Messages', icon: MessageCircle },
    { id: 'membership', label: 'Membership', shortLabel: 'Membership', icon: Sparkles },
    { id: 'profile', label: 'Your profile', shortLabel: 'Profile', icon: UserRound },
];

export function CoreApp() {
    const [token, setToken] = useState<string | null>(null);
    const [section, setSection] = useState('profile');
    function open(id: string) {
        window.dispatchEvent(new CustomEvent('solace-account-section', { detail: id }));
    }

    return <div className={'core-release' + (token ? ' core-member' : '')}>
        <NetworkStatus />
        <header className="core-header">
            <span className="brand"><span className="brand-symbol"><Heart size={24} aria-hidden="true" /></span>solace<span className="brand-dot">.</span></span>
            {token && <nav className="core-desktop-nav" aria-label="Member navigation">
                {navigation.map(({ id, label, icon: Icon }) => <button key={id} type="button" className={'nav-item ' + (section === id ? 'active' : '')} aria-current={section === id ? 'page' : undefined} onClick={() => open(id)}>
                    <Icon size={17} aria-hidden="true" /><span><T text={label} /></span>
                </button>)}
            </nav>}
            <div className="top-actions">
                <LocalePicker />
                {token && <NotificationBell token={token} onOpen={() => open('notifications')} />}
            </div>
        </header>
        <main className="core-main">
            <AccountWorkspace coreRelease onSectionChange={setSection} onSessionChange={setToken} />
        </main>
        {token && <nav className="mobile-bottom-nav" aria-label="Member navigation">
            {navigation.map(({ id, shortLabel, icon: Icon }) => <button key={id} type="button" className={section === id ? 'active' : ''} aria-current={section === id ? 'page' : undefined} onClick={() => open(id)}>
                <Icon aria-hidden="true" /><span><T text={shortLabel} /></span>
            </button>)}
        </nav>}
    </div>;
}
