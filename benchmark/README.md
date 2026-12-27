# Floor plan benchmark

72 floor plan drawings with exact answers, for anyone who turns drawings into buildings. Eight made-up floors, each drawn the way nine different offices might draw it. One command scores a reader and shows where it went wrong. Free to use, under this repository's MIT licence.

Why it exists: claims about reading floor plans are hard to check, because the drawings are usually private and the scoring is not shown.

## Score your reader

You need [uv](https://docs.astral.sh/uv/) and this repository. The drawings are in `drawings/`, one PDF each, and `answers/` holds the eight floors. The *office* style has more in its floors than the others do, so it has answers of its own (`01-office.json`).

1. Read every PDF in `drawings/` without looking at `answers/`.
2. Write one file per drawing, with the drawing's name: `my-answers/03-hatched.json` for `drawings/03-hatched.pdf`.
3. Run:

```bash
uv run --quiet tools/benchmark.py score my-answers --show report.html
```

An answer is a building in metres, with x = 0 on the leftmost vertical grid line and y = 0 on the lowest horizontal one, y going up:

```json
{"wallThickness": 0.3, "levels": [{
  "outline": [[0, 0], [12, 0], [12, 9], [0, 9]],
  "walls": [[[0, 4], [12, 4], 0.2]],
  "openings": [{"wall": 4, "at": 1.5, "width": 0.9, "kind": "door"}]
}]}
```

`outline` is the outside walls' middle lines, corner by corner. `walls` are the inside walls: start, end, thickness. `wall` counts the outline's sides first, from 0, then the inside walls; `at` is how far along the wall the opening starts. Furniture, room names and heights are not scored.

## How the score is worked out

Each floor gets the F1 score of three things (1 is perfect, and both misses and inventions cost), and its score is their mean. A floor that is not read gets 0.

- **Walls:** points every 10 cm along the inside walls. One counts when it lies within 20 cm of a wall in the other set.
- **Doors** and **windows:** one counts when its middle is within 50 cm of a true one of its kind. None is counted twice.
- **Rooms** stand beside the score, not in it: the share of the true rooms that come out with at least 90% of their area shared. This is what most people want a floor plan for, and one missing wall can lose two.

It is the same score as in the main README, so the numbers can be compared.

## Results

Our own reader with no AI (`tools/read_drawing.py --lines`), from the PDF alone, one run each, since it gives the same answer every time:

| Style | First run | Published floors | Fresh floors | Fresh floors, before |
|---|---|---|---|---|
| plain | 0.99 | 1.00 | 1.00 | 1.00 |
| hatched | 0.98 | 1.00 | 1.00 | 1.00 |
| solid | 0.99 | 1.00 | 1.00 | 1.00 |
| busy | 0.98 | 1.00 | 1.00 | 1.00 |
| bare | 0.00 | 1.00 | 1.00 | 0.84 |
| patchy | 0.88 | 1.00 | 0.98 | 0.92 |
| coloured | not run | 1.00 | 1.00 | 1.00 |
| outlined | 0.00 | 1.00 | 1.00 | 1.00 |
| office | 0.26 | 1.00 | 1.00 | 0.27 |
| All | 0.69 | 1.00 | 1.00 | 0.89 |

- **First run:** the reader the first time it was given each style, before anyone had worked on it. *All* is that of the first seven styles that were run, without *office*.
- **Published floors:** after fixing what each first run showed, on the same drawings. So this is not a clean test.
- **Fresh floors:** floors 401 to 407, scored once, after the last change to the reader. Nobody had looked at them. Clean for the floors, not for the styles.
- **Fresh floors, before:** the same seven floors with the reader as it was before *office* was added.

The result on the published floors in full:

| Style | Floors | Read | Score | Walls | Doors | Windows | Rooms |
|---|---|---|---|---|---|---|---|
| plain | 8 | 8 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| hatched | 8 | 8 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| solid | 8 | 8 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| busy | 8 | 8 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| bare | 8 | 8 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| patchy | 8 | 8 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| coloured | 8 | 8 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| outlined | 8 | 8 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| office | 8 | 8 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| All | 72 | 72 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |

| How far off, in mm | Half are within | 95% are within | Missed | Not there |
|---|---|---|---|---|
| Walls | 0 | 0 | 0 of 10794 m | 0 m |
| Doors and windows, the middle | 0 | 0 | 0 of 1624 | 0 |
| Doors and windows, the width | 0 | 0 | | |

**In millimetres.** The score only says whether a part was found. The second table says how far from its place it was put, taken every 10 cm along every wall. A CAD file holds exact lines, so what is found there is exact, once the place of the grid is right: until 26 December 2026 the grid was taken from the middle of its letters and not from its lines, which put everything 1.7 to 3.3 cm off. A drawing by hand, or a scan, is never that exact.

**Words drawn as shapes** (*outlined*) scored 0 until 26 December 2026. They are now recognised on this computer first, and their numbers are believed only when a row of dimensions adds up to its total. Those eight drawings were in view while that was made; the fresh ones were not.

**Printed in layer colours** (*coloured*) was added on the same day, after a real set printed that way gave no walls. So this style was made to fix a known fault, and a score of 1.00 on it says less than the others do. The *All* row counts it from then on.

**A working office's drawings** (*office*) were added last, with what the reader had met on the sheets of a real office: posts in the windows, tags turned along the walls, two outside walls in grey, toilet cubicles of thin panels, a glass screen drawn as one line, beams overhead, a striped floor, a door schedule in pictures, and windows of one width whose heights only the elevations tell apart. The reader had been worked on with that real set in view, and still scored only 0.48 the first time it was given these, against 0.26 for the reader before that work. Heights are not in the score. Counted apart, the 86 windows on the published *office* floors all got the height and sill the elevations show, and so did the 86 on floors 401 to 407.

**Where it fails.** On these drawings, almost nowhere any more. In *patchy*, a column in front of a window or a wall can still hide it. So this benchmark no longer tells a good reader from a better one on clean CAD files. It still does on scans, below, and real drawings are harder than any of these.

## Scans

`uv run --quiet tools/benchmark.py ours --scan 200` prints the same drawings, lays them on a pretend scanner (200 dots per inch, up to 1.6 degrees askew, with folds, uneven light, grain and dust, saved as JPEG) and reads the pictures. No text and no lines are left to go by.

| Style | Fresh floors (405 to 408) | The version before (401 to 404) |
|---|---|---|
| plain | 1.00 | 0.99 |
| hatched | 1.00 | 1.00 |
| solid | 1.00 | 0.84 |
| busy | 1.00 | 1.00 |
| bare | 0.98 | 0.97 |
| patchy | 0.96 | 0.95 |
| coloured | 0.96 | 0.96 |
| outlined | 1.00 | 0.99 |
| office | 0.81 | 0.76 |
| All | 0.97 | 0.94 |

`ours --scan 200 --floors 405-408` gives the first column again: 36 drawings, scored once, after the last change to the scan reader. Nobody had looked at scans of these floors, and all 36 were read. As CAD files they score 1.00. The second column was measured the same way, on the four floors before them, which were then worked on. The two are not the same floors, so read small differences as noise. The first version of the scan reader scored 0.84 on fresh floors, without the *office* style.

Half of the walls that were found lie within 17 mm of their place, and 95% within 41 mm. About 3% of the wall length was missed, and 5% of the doors and windows. Most of that is in *office*, the only style that is far behind its CAD files. It is uneven there: on the published floors that style scores 0.98 as scans, because what went wrong on those was looked at and mended.

A sheet that was fed in sideways or upside down is turned first, by which way round its words can be read. At 150 dots per inch the loss is larger: with the reader as it was before, 0.75 on four drawings that score 0.97 at 200.

**Real scans are harder.** A real one has creases, stamps, pencil notes and copies of copies. On five old survey sheets drawn by hand, which it had never seen, the reader found a floor on one; mended, it scores between 0.47 and 0.81 on them: see the main README, *Reading a floor with no AI*. Expect less than the numbers above.

**The reading with Claude has not been run here**, because it costs money. Results from other readers are welcome: open a pull request that adds a row, and say how many runs it took.

## What this does not tell you

**These drawings are easier than real ones.** A reader that scored 1.00 on *plain* scored 0.61 on ten real office floors it had never seen. Real sets have ramps, stairs, raised floors, odd angles, overlapping notes and mistakes. All floors here are rooms along a corridor with square corners. A good score here is needed for a good reader, and is not enough.

## Your own floors

Any numbers draw new floors, the same ones on every computer:

```bash
uv run --quiet tools/benchmark.py ours --floors 300-320
```

`uv run --quiet tools/benchmark.py ours --check` reads the published drawings and compares the result with this page. It runs on Linux and on a Mac for every change, and both must give these numbers.
