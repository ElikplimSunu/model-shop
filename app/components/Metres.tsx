'use client';

/** A length in metres to type over. It takes effect on Enter or when you leave it, and what is no length is put back. */
export default function Metres({ label, value, least, onSet }: { label: string; value: number; least?: number; onSet: (v: number) => void }) {
  const done = (el: HTMLInputElement) => { const v = Number(el.value.replace(',', '.')); if (el.value.trim() && v >= (least ?? 0.01) && Math.abs(v - value) > 5e-4) onSet(v); el.value = value.toFixed(2); };
  return <label className="metres">{label}<input key={value} type="text" inputMode="decimal" defaultValue={value.toFixed(2)} onBlur={(e) => done(e.currentTarget)} onKeyDown={(e) => { if (e.key === 'Enter') done(e.currentTarget); }} /> m</label>;
}
