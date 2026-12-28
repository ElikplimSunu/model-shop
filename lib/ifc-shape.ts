// The shape of a model that somebody brought in, on its way from their browser (app/components/Models.tsx) into the .ifc file (tools/to_ifc.py).

/** Corners in the thing's own frame, across, back and up, where it is 1 across, stands on 0 and its middle is over 0; triangles by their corners; one colour, 0 to 1. */
export type Shape = { points: [number, number, number][]; faces: [number, number, number][]; colour: [number, number, number] };
export const MOST_FACES = 6000; // Revit takes each as a face of its own

/** The shapes that a request brings, or null when they are not shapes. They come from outside, so each number is looked at. */
export function readShapes(given: unknown): Record<string, Shape> | null {
  if (given === undefined || given === null) return {};
  if (typeof given !== 'object' || Array.isArray(given)) return null;
  const three = (v: unknown, good: (n: number) => boolean) => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && good(n));
  for (const s of Object.values(given) as Partial<Shape>[]) {
    if (!s || !Array.isArray(s.points) || !Array.isArray(s.faces) || !s.faces.length || s.faces.length > MOST_FACES || s.points.length > MOST_FACES * 3) return null;
    const n = s.points.length;
    if (!s.points.every((p) => three(p, (v) => Math.abs(v) < 1000)) || !s.faces.every((f) => three(f, (i) => Number.isInteger(i) && i >= 0 && i < n) && new Set(f).size === 3) || !three(s.colour, (v) => v >= 0 && v <= 1)) return null;
  }
  return given as Record<string, Shape>;
}
