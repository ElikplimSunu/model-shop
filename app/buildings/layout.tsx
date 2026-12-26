import type { Metadata } from 'next';

// The page itself is a client component, so its tab title lives here.
export const metadata: Metadata = {
  title: 'Buildings',
  description: 'Turn a building\'s floor plans into the building: in 3D at true size, with every room, wall, door and window measured.',
};

export default function BuildingsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
