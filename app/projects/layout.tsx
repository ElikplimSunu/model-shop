import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Projects', description: 'Every building read on this computer, with its drawings, versions and files.' };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
