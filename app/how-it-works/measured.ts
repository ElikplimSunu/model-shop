// Every figure here is also in the README, and page.test.tsx compares the two. null = not run.
export const SCORES: { what: string; note: string; lines: number; claude: number | null }[] = [
  { what: 'Our demo clinic, 2 floors', note: 'A clean drawing we made ourselves', lines: 1, claude: null },
  { what: 'A real office, 2 floors', note: 'The rules were tuned on these two', lines: 0.86, claude: 0.95 },
  { what: 'The same office, 10 other floors', note: 'Never seen before, scored once', lines: 0.61, claude: null },
];
export const TIMES = [
  { name: 'TRELLIS.2', s: [133, 48, 91] },
  { name: 'TRELLIS v1', s: [52, 26, 24] },
  { name: 'Hunyuan3D-2.1', s: [104, 90, 80] },
];
