'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { Me } from '@/lib/people';
import { STATIC } from '@/lib/site';

// Who is signed in, and the screen that stands before the app until someone is. Without sign-in set up (the usual case, one
// person at their own computer) none of this shows. The locks themselves are in lib/guard.ts: this only says what they will say.
type Account = { signIn: boolean; ways: ('oidc' | 'saml')[]; me: Me | null; wrong?: string; left?: number };
const AccountContext = createContext<Account | null>(null);
/** Null until the app has answered. */
export const useAccount = () => useContext(AccountContext);

export default function AccountProvider({ children }: { children: React.ReactNode }) {
  const [account, setAccount] = useState<Account | null>(null);
  useEffect(() => {
    if (STATIC) return;
    fetch('/api/auth', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((d) => { if (d) setAccount(d); }).catch(() => { /* each page says that the app does not answer */ });
  }, []);
  return <AccountContext.Provider value={account}>{children}</AccountContext.Provider>;
}

const signOut = async () => { await fetch('/api/auth/out', { method: 'POST' }).catch(() => null); location.reload(); };

/** The name in the header, and what goes with it. On a phone it stands on the Projects page, because the header is full. */
export function AccountMenu() {
  const account = useAccount(), me = account?.me, box = useRef<HTMLDetailsElement>(null), path = usePathname();
  useEffect(() => { if (box.current) box.current.open = false; }, [path]);
  useEffect(() => {
    const close = (e: Event) => { if (box.current?.open && (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current.contains(e.target as Node))) box.current.open = false; };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, []);
  if (!me || me.local) return null;
  return (
    <details className="account" ref={box}>
      <summary>{me.name}</summary>
      <div>
        <p>{me.id}</p>
        {account.left !== undefined && <p>${account.left.toFixed(2)} left for AI and the GPU</p>}
        {me.role === 'admin' && <Link href="/projects/people">People and roles</Link>}
        <button type="button" onClick={signOut}>Sign out</button>
      </div>
    </details>
  );
}

/** Lets the page through, or stands in its place. How it works is open to anyone. */
export function Gate({ children }: { children: React.ReactNode }) {
  const account = useAccount(), path = usePathname();
  if (!account?.signIn || path.startsWith('/how-it-works') || (account.me && account.me.role !== 'none')) return children;
  const { me, ways, wrong } = account, q = new URLSearchParams(location.search), refused = q.get('refused'); // only ever drawn in the browser: the account is known after a fetch
  q.delete('refused');
  const next = encodeURIComponent(`${path}${q.size ? `?${q}` : ''}`);
  return (
    <main className="kept alone gate">
      <h1>{wrong ? 'Nobody can sign in yet' : me ? 'You are signed in, but have no role here yet' : 'Sign in to Model Shop'}</h1>
      {wrong ? <p>{wrong} Whoever runs this app has to set it before anyone is let in.</p>
        : me ? <><p>An administrator has to give {me.id} a role. Once they have, load this page again.</p><button type="button" className="second" onClick={signOut}>Sign out</button></>
        : <>
          <p>Use your organization&apos;s own account. Model Shop never sees your password.</p>
          {refused && <div className="err" role="alert"><p>{refused}</p></div>}
          {ways.map((w) => <a key={w} className="go" href={`/api/auth/start?with=${w}&next=${next}`}>{ways.length > 1 ? `Sign in with ${w === 'oidc' ? 'OpenID Connect' : 'SAML'}` : 'Sign in'}</a>)}
        </>}
    </main>
  );
}
