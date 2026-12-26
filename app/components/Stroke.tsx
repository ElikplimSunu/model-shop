import type { SVGProps } from 'react';
import type { Point } from '@/lib/building';

/** A wall or opening as one thick line of a plan, bent where its wall is. X and Y turn metres into pixels. */
export default function Stroke({ of: { from, to, via }, X, Y, ...rest }: { of: { from: Point; to: Point; via?: Point[] }; X: (x: number) => number; Y: (y: number) => number } & SVGProps<SVGPolylineElement & SVGLineElement>) {
  return via ? <polyline {...rest} points={via.map(([x, y]) => `${X(x)},${Y(y)}`).join(' ')} style={{ fill: 'none' }} /> : <line {...rest} x1={X(from[0])} y1={Y(from[1])} x2={X(to[0])} y2={Y(to[1])} />;
}
