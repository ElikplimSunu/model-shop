import type { Metadata } from 'next';

// The page itself is a client component, so its tab title lives here.
export const metadata: Metadata = {
  title: 'Objects',
  description: 'Turn a photo or a description into a 3D model you can turn, inspect and download.',
};

export default function ObjectsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
