# Floor plan benchmark

64 floor plan drawings with exact answers, for anyone who turns drawings into buildings. Eight made-up floors, each drawn the way eight different offices might draw it. One command scores a reader and shows where it went wrong. Free to use, under this repository's MIT licence.

Why it exists: claims about reading floor plans are hard to check, because the drawings are usually private and the scoring is not shown.

## Score your reader

You need [uv](https://docs.astral.sh/uv/) and this repository. The drawings are in `drawings/`, one PDF each, and `answers/` holds the eight floors.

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

| Style | First run | Published floors | Fresh floors |
|---|---|---|---|
| plain | 0.99 | 1.00 | 0.99 |
| hatched | 0.98 | 1.00 | 0.99 |
| solid | 0.99 | 1.00 | 0.99 |
| busy | 0.98 | 1.00 | 0.99 |
| bare | 0.00 | 0.84 | 0.91 |
| patchy | 0.88 | 0.94 | 0.92 |
| coloured | not run | 1.00 | 0.99 |
| outlined | 0.00 | 1.00 | 1.00 |
| All | 0.69 | 0.97 | 0.97 |

- **First run:** the reader as it was before it had seen any of these drawings. It read none of the *bare* ones, and missed the doors without a swing in *patchy* ones.
- **Published floors:** after fixing what the first run showed, on the same drawings. So this is not a clean test.
- **Fresh floors:** the same reader on floors 201 to 208, which nobody had looked at, drawn in the same styles. Clean for the floors, not for the styles. They were scored a second time after a fix that makes every computer give the same answer; one style moved by 0.01. Then one of them (205) showed a mistake, windows lost where the hatching of the next wall begins just before a corner. With that fixed, *hatched* and *busy* went from 0.95 to 0.99, so these eight floors are no longer unseen.

Today's result on the published floors in full:

| Style | Floors | Read | Score | Walls | Doors | Windows | Rooms |
|---|---|---|---|---|---|---|---|
| plain | 8 | 8 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| hatched | 8 | 8 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| solid | 8 | 8 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| busy | 8 | 8 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| bare | 8 | 8 | 0.84 | 0.90 | 0.86 | 0.75 | 0.81 |
| patchy | 8 | 8 | 0.94 | 1.00 | 1.00 | 0.84 | 1.00 |
| coloured | 8 | 8 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| outlined | 8 | 8 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| All | 64 | 64 | 0.97 | 0.98 | 0.98 | 0.95 | 0.98 |

**Words drawn as shapes** (*outlined*) scored 0 until 26 December 2026. They are now recognised on this computer first, and their numbers are believed only when a row of dimensions adds up to its total. Those eight drawings were in view while that was made; the fresh ones were not.

**Printed in layer colours** (*coloured*) was added on the same day, after a real set printed that way gave no walls. So this style was made to fix a known fault, and a score of 1.00 on it says less than the others do. The *All* row counts it from then on.

**Where it fails.** On hairline drawings it takes some wall faces and glass lines for each other. Where most windows are tagged it leaves out those that are not.

**The reading with Claude has not been run here**, because it costs money. Results from other readers are welcome: open a pull request that adds a row, and say how many runs it took.

## What this does not tell you

**These drawings are easier than real ones.** The same reader that scores 1.00 on *plain* scored 0.61 on ten real office floors it had never seen. Real sets have ramps, stairs, raised floors, odd angles, overlapping notes and mistakes. All floors here are rooms along a corridor with square corners. A good score here is needed for a good reader, and is not enough.

## Your own floors

Any numbers draw new floors, the same ones on every computer:

```bash
uv run --quiet tools/benchmark.py ours --floors 300-320
```

`uv run --quiet tools/benchmark.py ours --check` reads the published drawings and compares the result with this page. It runs on Linux and on a Mac for every change, and both must give these numbers.
