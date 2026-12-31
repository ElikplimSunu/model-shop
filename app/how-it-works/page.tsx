import type { Metadata } from 'next';
import { BASE } from '@/lib/site';
import { SCORES, TIMES } from './measured';

export const metadata: Metadata = { title: 'How it works', description: 'How Model Shop turns a drawing into a building and a photo into a model, and how good the results are.' };

const PLAN = `${BASE}/samples/clinic-drawing`;

const Score = ({ v }: { v: number | null }) => v === null
  ? <td className="none">not run</td>
  : <td className="score"><span className="num">{v.toFixed(2)}</span><i aria-hidden="true"><b style={{ width: `${v * 100}%` }} /></i></td>;

export default function HowItWorks() {
  return (
    <main className="how">
      <header>
        <h1>How a drawing becomes a building</h1>
        <p className="lede">
          Model Shop measures a CAD drawing set, finds the walls, doors and windows, and puts them up as a building in
          metres. The rooms are then worked out from the walls. It is a first draft, and it needs your eye before anyone relies on it.
        </p>
      </header>

      <figure>
        <a href={`${PLAN}/check-0.jpg`} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element -- one fixed picture, also served by the static copy */}
          <img src={`${PLAN}/check-0.jpg`} width={1600} height={1224} alt="Ground floor plan of a small clinic. The walls the reader found are drawn over it in blue, the doors in orange and the windows in purple." />
        </a>
        <figcaption>
          <span className="keys"><span className="key" data-k="wall">Walls</span> <span className="key" data-k="door">Doors</span> <span className="key" data-k="window">Windows</span></span>
          The check picture for our demo clinic: the reading drawn over the original plan. A wall with no colour on it was
          missed, and colour where there is no wall was made up.
        </figcaption>
      </figure>

      <section>
        <h2>What happens to a drawing</h2>
        <dl className="stages">
          <div><dt>The floor plans are found</dt><dd>The sheets&apos; own titles and grid lines show which pages hold a whole floor. Claude looks at a small picture of any page they leave open.</dd></div>
          <div><dt>The scale is measured</dt><dd>The app finds the grid bubbles and the dimensions written between them, and works out the scale from those. The scale printed on the sheet is used only when nothing on it can be measured, and the page then says so. No AI takes part in this.</dd></div>
          <div><dt>You choose the floors</dt><dd>The page lists what it found with an estimated price, and waits. Nothing costly starts before you say so.</dd></div>
          <div><dt>The walls, doors and windows are read</dt><dd>Claude reads one floor at a time, with the measured grid and scale in front of it.</dd></div>
          <div><dt>The rooms are worked out</dt><dd>Every space closed by walls is a room, and its area is arithmetic. Its name and number come from the text on the drawing. No AI here either.</dd></div>
          <div><dt>You check it</dt><dd>Compare each floor with its check picture. The page also lists the rooms that look wrong, such as a space with two names, which often means a missed wall. With a scan of the real floor, it also lists the walls that do not stand where they were drawn.</dd></div>
        </dl>
      </section>

      <section>
        <h2>Or keep the drawing on your computer</h2>
        <p>
          Tick <strong>This drawing must not leave this computer</strong> and no AI is used at all. Walls are found as pairs of
          parallel lines, doors by their swings, and windows by the glass drawn in the outside walls. It is free and takes
          about two seconds a floor. It reads no furniture, and it makes more mistakes, as the scores below show.
        </p>
      </section>

      <section>
        <h2>How good it is</h2>
        <p>
          We compared readings with answers checked by hand. A score of 1 means every inside wall, door and window was
          found and nothing was made up; 0 means nothing matched.
        </p>
        <div className="wide">
          <table className="scores">
            <thead><tr><th scope="col">Drawing</th><th scope="col">On this computer, no AI</th><th scope="col">Claude</th></tr></thead>
            <tbody>
              {SCORES.map((r) => <tr key={r.what}><th scope="row">{r.what}<small>{r.note}</small></th><Score v={r.lines} /><Score v={r.claude} /></tr>)}
            </tbody>
          </table>
        </div>
        <p>
          The last row is the fair test of the no-AI way, and it is not good enough to use unchecked. It is from the first
          version of the rules. We have worked on them since with all 12 floors in view, and today those ten score 0.94, which
          says little about another building. The no-AI way still takes some desks, ramps and wall finishes for walls. Claude
          has been scored on two floors only, of one office building, and the answers were first drafted with Claude&apos;s
          help, which may flatter it. Drawings from three other offices were
          tried since, all of public buildings, and none could be read at first. Mended, the no-AI way scores 0.90 and 0.91
          on the two floors of a clinic, and 0.26 and 0.81 on a building whose drawings are only pictures. Of five old
          buildings drawn by hand and scanned, it found a floor on one at first. Mended, it scores between 0.47 and 0.81 on them.
          On three floors of a large university building, held against the digital model its designers made, its walls score
          0.92 to 0.93 and its doors 0.93 to 0.94.
        </p>
        <p>
          Every part of a reading is marked sure or to check. On those 12 floors, read with no AI, 96% of the parts marked sure
          were right, against 73% of the walls marked to check.
        </p>
        <p>
          Reading with Claude costs about $0.50 a floor. One whole set of 12 floors took 11 minutes and cost $5.91.
        </p>
      </section>

      <section>
        <h2>What a room could look like</h2>
        <div className="two">
          {(['plain', 'imagined'] as const).map((k) => (
            <figure key={k}>
              {/* eslint-disable-next-line @next/next/no-img-element -- fixed pictures, also served by the static copy */}
              <img src={`${BASE}/samples/meeting-${k}.jpg`} width={768} height={610} loading="lazy" alt={k === 'plain' ? 'The meeting room of the demo clinic as the drawing gives it: white walls, an open door, a window, a table and six chairs in plain colours.' : 'The same room from the same spot, painted: the walls, the door, the window, the table and the chairs are where they were, and the wood, the carpet and the daylight look real.'} />
              <figcaption>{k === 'plain' ? 'What the drawing says' : 'Imagined: only the walls, the door, the window and the places of the furniture are from the drawing'}</figcaption>
            </figure>
          ))}
        </div>
        <p>
          The walk shows what the drawing says and nothing else. If you like, an image model paints a room over it, on your
          own computer. It may paint, but it may not build: the app knows where every corner, door and window is in each
          picture, measures the painted one against that, and leaves out what is wrong: a wall that moved, a window that is missing, a chair that nobody drew.
          What is left is laid on the walls, the floor and the furniture point by point, so it stays where it is while you walk about.{' '}
          <a href={`${BASE}/buildings/#clinic`}>Walk through the finished clinic</a>.
        </p>
      </section>

      <section>
        <h2>What it cannot do yet</h2>
        <ul>
          <li>Scans as well as CAD files. Without AI, the lines are traced from the picture first, and more is missed: 0.97 against 1.00 on our own made-up drawings, and 0.47 to 0.81 on five real sheets drawn by hand, of which it could read only one before we worked on them. A flat sheet at 200 dots per inch or more works best. A DWG has to be saved as a DXF first.</li>
          <li>Curved walls and pitched roofs for certain. A curved wall is read from the drawing’s lines, with or without AI, tried on one real house with two round ends. A pitched roof is read where the elevations or a section mark the heights of its eaves and its ridge and draw its slopes, tried on made-up drawings only. Else it is drawn flat.</li>
          <li>Doors with no swing drawn, such as sliding and folding ones, are often missed without AI, so check the doors first.</li>
          <li>Heights. They come from the level marks on the plans, sections and elevations, and from the door and window schedules. What none of them gives is a usual height, and is marked as assumed.</li>
        </ul>
      </section>

      <section>
        <h2>How a photo becomes a model</h2>
        <p>
          Objects work differently: here an AI model makes up the shape. The background of the photo is cut away, and a vision
          model turns what is left into numbers that describe it. A second model decides roughly where the object fills space,
          then adds the fine shape and the colour. The sides that the photo does not show are guessed, so you can add up to three more photos of the same object. The result has
          no real size until you measure one side of the object and type it in. Then it can go into a building, at that size.
        </p>
        <p>
          A description takes one more step. It first becomes a picture that you approve, and then goes the same way as a photo.
          A whole building from a photo has not been tested, because these models learned mostly from single objects.
        </p>
        <h3>Three models on the same three photos</h3>
        <div className="wide">
          <table className="times">
            <thead><tr><th scope="col">Model</th><th scope="col">Cut-out</th><th scope="col">Chair</th><th scope="col">Mug</th></tr></thead>
            <tbody>
              {TIMES.map((m) => <tr key={m.name}><th scope="row">{m.name}</th>{m.s.map((s, i) => <td key={i} className="num">{s} s</td>)}</tr>)}
            </tbody>
          </table>
        </div>
        <p className="hint">Seconds of work on a rented GPU once the model is loaded, one run each. Photos use TRELLIS.2 unless you choose another.</p>
      </section>
    </main>
  );
}
