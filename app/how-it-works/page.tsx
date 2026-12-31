import type { Metadata } from 'next';
import { BASE } from '@/lib/site';
import Crew from './crew';
import { SCORES, TIMES } from './measured';

export const metadata: Metadata = { title: 'How it works', description: 'How Model Shop turns a drawing into a building and a photo into a model, and how good the results are.' };

const PLAN = `${BASE}/samples/clinic-drawing`;

const Score = ({ v }: { v: number | null }) => v === null
  ? <td className="none">not run</td>
  : <td className="score"><span className="num">{v.toFixed(2)}</span><i aria-hidden="true"><b style={{ width: `${v * 100}%` }} /></i></td>;

/** What happens to a drawing, and to a photo. */
const DRAWING = [
  ['Find the floor plans', 'The sheets\u2019 own titles and grid lines show which pages hold a whole floor. Claude looks at a small picture of any page they leave open.'],
  ['Measure the scale', 'From the grid bubbles and the dimensions written between them. The scale printed on the sheet is used only when nothing on it can be measured, and the page then says so. No AI takes part.'],
  ['You choose the floors', 'The page lists what it found with an estimated price, and waits. Nothing costly starts before you say so.'],
  ['Read the walls', 'Claude reads the walls, doors and windows one floor at a time, with the measured grid and scale in front of it.'],
  ['Work out the rooms', 'Every space closed by walls is a room, and its area is arithmetic. Its name and number come from the text on the drawing. No AI here either.'],
  ['You check it', 'Compare each floor with its check picture. The page lists what looks wrong, such as a space with two names, which often means a missed wall.'],
];
const PHOTO = [
  ['Read the photo', 'The background is cut away, then a vision model turns what is left into numbers that describe it.'],
  ['Block out', 'A second model decides roughly where the object fills space, like massing blocks on a site model.'],
  ['Detail', 'There it adds the fine shape and the colour. The sides that no photo shows are guessed, so you can add up to three more photos of the same object.'],
  ['Give it a size', 'It has no real size until you measure one side of the object and type it in. Then it can go into a building, at that size.'],
];

/* data-cs says how the cursors draw a part: "media" in one piece, "none" not at all but what is in it; data-cs-ignore is there at once. */
const Steps = ({ of, H = 'h3' }: { of: string[][]; H?: 'h2' | 'h3' }) => (
  <ol className="steps" data-cs="none">
    {of.map(([name, text], i) => <li key={name} data-cs="none"><div className="n">{i + 1}</div><H>{name}</H><p>{text}</p></li>)}
  </ol>
);

export default function HowItWorks() {
  return (
    <main className="how notes" data-cs="none">
      <Crew of="main.notes" />
      <header data-cs-ignore>
        <p className="label"><b>A-03</b>General notes</p>
        <h1>How a drawing becomes a building</h1>
        <p className="lede">
          Model Shop measures a CAD drawing set, finds the walls, doors and windows, and puts them up as a building in
          metres. It is a first draft, and it needs your eye before anyone relies on it.
        </p>
      </header>

      <Steps of={DRAWING} H="h2" />

      <section className="cols" data-cs="none">
        <figure data-cs="none">
          <a href={`${PLAN}/check-0.jpg`} target="_blank" rel="noreferrer" data-cs="media">
            {/* eslint-disable-next-line @next/next/no-img-element -- one fixed picture, also served by the static copy */}
            <img src={`${PLAN}/check-0.jpg`} width={1600} height={1224} data-cs="skip" alt="Ground floor plan of a small clinic. The walls the reader found are drawn over it in blue, the doors in orange and the windows in purple." />
          </a>
          <figcaption data-cs-ignore>
            <span className="keys"><span className="key" data-k="wall">Walls</span> <span className="key" data-k="door">Doors</span> <span className="key" data-k="window">Windows</span></span>
            The check picture for our demo clinic: the reading drawn over the original plan. A wall with no colour on it was
            missed, and colour where there is no wall was made up.
          </figcaption>
        </figure>
        <div className="card">
          <h2>Or keep the drawing on your computer</h2>
          <p>
            Tick <strong>This drawing must not leave this computer</strong> and no AI is used at all. Walls are found as pairs of
            parallel lines, doors by their swings, and windows by the glass drawn in the outside walls.
          </p>
          <p>It is free and takes about two seconds a floor. It reads no furniture, and it makes more mistakes, as the scores below show.</p>
        </div>
      </section>

      <section className="cols even" data-cs="none">
        <div data-cs="none">
          <h2>How good it is</h2>
          <p>
            We compared readings with answers checked by hand. A score of 1 means every inside wall, door and window was
            found and nothing was made up; 0 means nothing matched.
          </p>
          <div className="wide" data-cs="media" data-cs-dir="t">
            <table className="scores" data-cs="skip">
              <thead><tr><th scope="col">Drawing</th><th scope="col">On this computer, no AI</th><th scope="col">Claude</th></tr></thead>
              <tbody>
                {SCORES.map((r) => <tr key={r.what}><th scope="row">{r.what}<small>{r.note}</small></th><Score v={r.lines} /><Score v={r.claude} /></tr>)}
              </tbody>
            </table>
          </div>
        </div>
        <div className="small" data-cs="none">
          <h3>What the scores do not say</h3>
          <p>
            The last row is the fair test of the no-AI way, and it is not good enough to use unchecked. It is from the first
            version of the rules. We have worked on them since with all 12 floors in view, and today those ten score 0.94, which
            says little about another building. The no-AI way still takes some desks, ramps and wall finishes for walls. Claude
            has been scored on two floors only, of one office building, and the answers were first drafted with Claude&apos;s
            help, which may flatter it.
          </p>
          <p>
            Drawings from three other offices were tried since, all of public buildings, and none could be read at first. Mended,
            the no-AI way scores 0.90 and 0.91 on the two floors of a clinic, and 0.26 and 0.81 on a building whose drawings are
            only pictures. Of five old buildings drawn by hand and scanned, it found a floor on one at first. Mended, it scores
            between 0.47 and 0.81 on them. On three floors of a large university building, held against the digital model its
            designers made, its walls score 0.92 to 0.93 and its doors 0.93 to 0.94.
          </p>
          <p>
            Every part of a reading is marked sure or to check. On those 12 floors, read with no AI, 96% of the parts marked sure
            were right, against 73% of the walls marked to check.
          </p>
          <p>Reading with Claude costs about $0.50 a floor. One whole set of 12 floors took 11 minutes and cost $5.91.</p>
        </div>
      </section>

      <section data-cs="none">
        <h2>What a room could look like</h2>
        <div className="two" data-cs="none">
          {(['plain', 'imagined'] as const).map((k) => (
            <figure key={k} data-cs="none">
              {/* eslint-disable-next-line @next/next/no-img-element -- fixed pictures, also served by the static copy */}
              <img data-cs="media" src={`${BASE}/samples/meeting-${k}.jpg`} width={768} height={610} loading="lazy" alt={k === 'plain' ? 'The meeting room of the demo clinic as the drawing gives it: white walls, an open door, a window, a table and six chairs in plain colours.' : 'The same room from the same spot, painted: the walls, the door, the window, the table and the chairs are where they were, and the wood, the carpet and the daylight look real.'} />
              <figcaption data-cs-ignore>{k === 'plain' ? 'What the drawing says' : 'Imagined: only the walls, the door, the window and the places of the furniture are from the drawing'}</figcaption>
            </figure>
          ))}
        </div>
        <p>
          The walk shows what the drawing says and nothing else. If you like, an image model paints a room over it, on your
          own computer. It may paint, but it may not build: the app knows where every corner, door and window is in each
          picture, measures the painted one against that, and leaves out what is wrong: a wall that moved, a window that is missing, a chair that nobody drew.
          What is left is laid on the walls, the floor and the furniture point by point, so it stays where it is while you walk about.
        </p>
        <p><a href={`${BASE}/buildings/#clinic`}>Walk through the finished clinic</a></p>
      </section>

      <section data-cs="none">
        <h2>What it cannot do yet</h2>
        <dl className="limits" data-cs="none">
          <div data-cs="none"><dt>Every scan</dt><dd>It reads scans as well as CAD files. Without AI, the lines are traced from the picture first, and more is missed: 0.97 against 1.00 on our own made-up drawings, and 0.47 to 0.81 on five real sheets drawn by hand, of which it could read only one before we worked on them. A flat sheet at 200 dots per inch or more works best. A DWG has to be saved as a DXF first.</dd></div>
          <div data-cs="none"><dt>Curved walls and pitched roofs for certain</dt><dd>A curved wall is read from the drawing’s lines, with or without AI, tried on one real house with two round ends. A pitched roof is read where the elevations or a section mark the heights of its eaves and its ridge and draw its slopes, tried on made-up drawings only. Else it is drawn flat.</dd></div>
          <div data-cs="none"><dt>Doors with no swing drawn</dt><dd>Sliding and folding ones are often missed without AI, so check the doors first.</dd></div>
          <div data-cs="none"><dt>Heights that nobody wrote down</dt><dd>They come from the level marks on the plans, sections and elevations, and from the door and window schedules. What none of them gives is a usual height, and is marked as assumed.</dd></div>
        </dl>
      </section>

      <header>
        <h2 className="big">How a photo becomes a model</h2>
        <p className="lede">Objects work differently: here an AI model makes up the shape, the way a model maker builds a massing model and then adds the detail.</p>
      </header>

      <Steps of={PHOTO} />

      <section className="cols even" data-cs="none">
        <div data-cs="none">
          <h3>Three models on the same three photos</h3>
          <div className="wide" data-cs="media" data-cs-dir="t">
            <table className="times" data-cs="skip">
              <thead><tr><th scope="col">Model</th><th scope="col">Cut-out</th><th scope="col">Chair</th><th scope="col">Mug</th></tr></thead>
              <tbody>
                {TIMES.map((m, i) => <tr key={m.name} className={i ? undefined : 'used'}><th scope="row">{m.name}</th>{m.s.map((s, k) => <td key={k} className="num">{s} s</td>)}</tr>)}
              </tbody>
            </table>
          </div>
          <p className="hint">Seconds of work on a rented GPU once the model is loaded, one run each. Photos use TRELLIS.2 unless you choose another.</p>
        </div>
        <div className="card">
          <h3>From a description</h3>
          <p>A description takes one more step. It first becomes a picture that you approve, and then goes the same way as a photo.</p>
          <p>A whole building from a photo has not been tested, because these models learned mostly from single objects.</p>
        </div>
      </section>
    </main>
  );
}
