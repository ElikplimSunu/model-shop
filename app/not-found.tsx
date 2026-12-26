import type { Metadata } from 'next';
import Link from 'next/link';
import { OBJECTS } from '@/lib/site';

export const metadata: Metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <main className="block">
      <h1>Page not found</h1>
      <p>There is nothing at this address. Go to {OBJECTS && <><Link href="/">Objects</Link>, </>}<Link href="/buildings">Buildings</Link> or <Link href="/how-it-works">How it works</Link>.</p>
    </main>
  );
}
