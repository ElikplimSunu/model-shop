# Model Shop

Turn a building's floor plans (CAD drawings, made in computer-aided design software) into the building: in 3D at true size, with every room, wall, door and window measured, ready for Revit, Excel and energy programs.
A photo or a short description of an object becomes a 3D model too.

Model Shop is a web app that runs on your own computer and is reachable only from it.
A smaller public copy, with the Buildings page and the assistant but no AI models, is at https://elikplimsunu.github.io/model-shop/.
The heavy AI work runs on rented GPUs (graphics cards that do the maths for AI models) on [Modal](https://modal.com), plus two hosted services: NVIDIA's API for one picture model and the Claude API for reading drawings.

**A drawing becomes a building** (read by Claude, or on your own computer with no AI)

![The Buildings page: what was read from a clinic's drawing lies over the plan, the clinic turns in 3D at true size, its roof is lifted, a scan of the floor shows one wall that was built elsewhere, and one walks through the clinic with its rooms painted by an image model, marked as imagined](docs/media/buildings.gif)

**A photo becomes a 3D model**

![The Objects page: a photo of a carved wooden chair goes in, the clock runs while the GPU works, and the chair comes back as a 3D model that is turned round and shown as a wireframe](docs/media/photo-to-3d.gif)

**A description becomes a picture you check, then a 3D model**

![The Objects page: a typed description becomes a picture of a lounge chair, the picture becomes a 3D model, and a height of 80 cm is typed to give it its real size](docs/media/words-to-3d.gif)

Both are real runs from a cold GPU, 3 min 36 s and 3 min 58 s; only the waiting is sped up.

## Contents

- [What it does](#what-it-does)
- [How it works](#how-it-works)
- [The models](#the-models)
- [Set it up from scratch](#set-it-up-from-scratch)
- [Run it](#run-it)
- [The assistant](#the-assistant)
- [Test it](#test-it)
- [Project structure](#project-structure)
- [Costs and speed](#costs-and-speed)
- [Security](#security)
- [Limitations](#limitations)
- [Credits](#credits)
- [Licence](#licence)

## What it does

The app's pages are linked from the header. Switching pages never drops a model that is still being made: the run log and the job on the GPU live in the shared page frame.

### Buildings (`/`)

- **Where things are.** The bar over the view says how you look at the building: **3D**, **Walk**, **Plan**, or the **Drawing** it was read from. The tools for that way of looking stand on a shelf beside the view, or under it on a phone, and what a tool can be told comes under the view while you use it. **Download** holds the files for other programs, and **Files**, on the right, says what goes into them.
- **From a drawing.** Upload a CAD drawing set as a PDF or a DXF (up to 200 MB). Claude Opus 5.5 reads it floor by floor into the same numbers, and the building appears in the viewer. You choose which floors to read, with a price shown before anything costly starts. Each floor gets a check picture: the reading drawn in colour over the original plan (blue walls, orange doors, purple windows, red furniture), so you can see at a glance what was read right and what was missed.
- **A sample drawing, in one click.** No drawing set to hand? This opens our own made-up clinic, read from its PDF drawings with no AI and no key, with its check pictures beside it. It works in the static copy too.
- **Check it on the drawing.** Every wall, door and window that was read says where it came from and whether a second sign in the drawing confirms it. **Check** lists the ones to look at, floor by floor, the longest walls first. Pick one and it is marked on the drawing itself, on the plan and in 3D.
- **Correct it there too.** Press **Drawing** to see the reading lying over the sheet it came from. Click a wall, door or window to keep it, move it, resize it or delete it; draw a missing one; bring back a pair of lines the reader left out. Undo goes back step by step, and you can always return to what was first read. Corrections are saved with the drawing on your computer, and download as a checked reading (`.json`: the same numbers as everywhere here, with what a person looked at). **Accept this reading** puts your name and the date to exactly these numbers: any later change withdraws it. A one-page report to print says how each part was found, what a person checked and what is still in doubt, and gives no accuracy, since none was measured for your drawing. The name goes into the .ifc too. It is a statement and no digital signature: anyone can type a name. The keyboard works as well: arrows to go from part to part, Enter to keep, Delete to remove.
- **From your own words.** Ask the assistant for "a flat with two bedrooms, a kitchen open to the living room and a bathroom". The model only names the rooms, their sizes and the doors that you spoke of. Everything else follows from fixed rules, with no AI: the rooms are laid out on both sides of a hall (`lib/layout.ts`), or stay where you said they are; then come walls that leave every room its inside size, a way into each room, stairs between the floors, a window in the rooms that have an outside wall, a roof, and the furniture that such rooms usually hold, placed so that one can still walk everywhere (`lib/drawn.ts`). Rooms that overlap or stand apart are refused with the reason, and so is a flat with one bedroom when two were asked for, so the model can mend it. What nobody asked for is listed under the rooms as **What was assumed**, the page says that the building was drawn from your words, and one undo brings the old one back.
- **A link that holds the building.** **Download**, then **Link**, copies an address with the whole building in it. Whoever opens it has the same building in 3D, to walk through, measure and download, with nothing installed and no account. The building is in the part of the address after the #, which browsers never send to a server, so nothing is uploaded or kept anywhere. Left out are who accepted a reading, where on a sheet each part was read, and objects of your own. A building too large for a link that every program passes on whole (24,000 characters) is refused; send its .json file then. A link that was cut off on the way says so.
- **A building typed as measurements.** You describe the building as numbers in metres, in JSON (a plain text format for structured data): the outline of each floor, the inside walls (each may give its own thickness), which walls are curved (`curves`: the wall's number, and how far its middle stands out from the straight line between its ends), a pitched roof (`roof`: the heights of its eaves and its ridge, and either which way the ridge runs, for a gable at each end, or `hip`, for a slope up from every wall, or `wings`, for a ridge along each wing with a gable at its end), the doors and windows (a door may say how it opens), the floor heights, and optionally the grid lines. Code in `lib/building.ts` turns those numbers into exact walls, glass, window frames and floor slabs. No AI is involved here, so nothing is guessed. Six samples are built in, from a studio to a two-storey house with two gabled wings.
- **Rooms.** Every space closed by walls is a room, listed with its area under its floor, and named from the labels in the numbers. A drawing's own room names and numbers are picked up from its text, with no AI. A room is measured to the inside faces of its walls, doorways closed; the floor's own area is measured inside the wall centrelines, so it is larger. Areas are exact for the numbers on the page. For a drawing they are only as good as the walls that were read: a missed wall turns two rooms into one, which then shows both names, and short notes inside a room can pass for its name.
- **A floor plan with the rooms on it.** Switch the view from 3D to Plan to see one floor from above, to scale: walls at their thickness, windows, door openings, fittings, grid lines, and each room's number, name and area. Pick a room on the plan or in the list and it is marked in both. A room to check is highlighted in both. The plan can be made larger, and works with the arrow keys. A door is drawn with its swing when that is known, and as a gap when it is not.
- **Room outlines as files.** Under **Files**, each floor's rooms download as `.dxf` (for CAD and space software) and `.geojson`, in metres from the building's own corner. The `.dxf` keeps fixed layers: `ROOM-OUTLINE`, `ROOM-HOLE`, `ROOM-NUMBER`, `ROOM-NAME` and `ROOM-AREA`. You choose whether rooms are measured to the inside faces of the walls or to their middle. Above each list, the page says what to check first and where: a space with two names or none, a room without a number, a label outside every room. Those rooms are marked in the list too, as with a highlighter. The two files are made in the browser, so they work in the static copy too. The clinic's `.dxf` was opened in LibreCAD 2.2 and linked in Revit 2026.5 on 27 Dec 2026: in metres, on its layers and in their colours, with every name, number and area. Not yet tried in AutoCAD.
- **Mistakes in plain words.** If the numbers do not make a valid building (a window longer than its wall, say), the page lists what to fix and keeps showing the last version that worked.
- **The 3D view.** True scale, the length of each outside wall along its outer face, labelled on the ground floor, the outside width, depth and height, a late-afternoon sun with shadows, lift the roof, show fewer floors, and download the building as `.glb`, or as `.ifc` for Revit. A per-floor summary gives each floor's area, walls, doors, windows and height.
- **Projects.** Every building read on this computer, on one page: its drawings (later issues of one building can be put together), how much is left to check, and its files. Each correction makes a version that says what changed. Any version can be opened again and made the newest. Many drawings can be sent in at once; those marked as not leaving this computer are read without stopping to ask, because that is free, and whatever could not be read stands in one list with the reason. It is all in `.drawings/`, beside the drawings.
- **History.** Who sent in, read again, changed, accepted, downloaded, moved, renamed or deleted what, when, and which version: an append-only log in `.drawings/log.jsonl`, shown from the Projects page and exported as `.csv`. It holds ids and numbers, never a drawing's name or content, nor a key. Each line carries the fingerprint of the line before, so the page says when one was changed or taken out. It cannot tell when lines were cut off the end, so keep exports elsewhere if that matters. A file that a page makes in the browser is reported by the browser.
- **Walk through it.** Press **Walk** to stand in the largest room at eye height, 1.6 m. Go about with the arrow keys or W A S D, faster with Shift, or by holding the arrows on the view. Click the view and the mouse looks round by itself, until Esc; or drag it. **Full screen** puts the building over the whole screen. A game controller works too: the left stick walks, the right one looks, the shoulder buttons go from room to room. Walls and furniture stop you, and stairs take you up and down where the building has them. **Stand in** takes you straight to any room on any floor. What is in the middle of the view is named, with its size: a wall, a window, a chair, the room a door leads to, and whether the reading was in doubt. **Find** takes a room's name or number, or a door's mark, and lays arrows on the floor all the way there, over the stairs too, with the metres left; when no way leads there it says so, which often means a door is missing in the drawing. A small map shows this floor and where you are; click on it to stand somewhere else. If your device asks for less motion you get still views, a quarter turn at a time.
- **Walk through it with a headset on.** In a headset's own browser, or on a computer that a headset is connected to, **Enter VR** puts the building round you at its true size. Nothing is installed. Point at the floor, pull the trigger and let go, and you are there; without controllers, look at the floor and pinch. The left stick walks, the right one turns you in steps of 30 degrees, A and B go from room to room. Your own steps count too, and when your head goes into a wall the view turns dark. What you point at is named, and a way you asked for with **Find** lies on the floor. Browsers allow this only on a secure address (`https`, or `localhost`). It was tested with a simulated Quest 3, where the demo clinic is about 60 things to draw for both eyes together; nobody has tried it in a real headset yet.
- **See it with its surfaces.** Inside, every room has a floor, walls and a ceiling: carpet in an office, tiles in a toilet, boards in a living room. A plan seldom says what they are, so the app takes what rooms of that kind usually have, by the room's name, and marks it **assumed**; a room whose name says nothing stays plain. Press **Surfaces** while walking, or pick a room on the plan, and choose something else, for that room or for all rooms of its kind. What you chose is kept with the building. It goes into the `.ifc` as the covering of each room's floor, walls and ceiling, without what is only assumed; into the `.xlsx`, where two sheets give the square metres of every surface and how many of them are assumed; and into the `.glb`, where each surface is an object with its room's name. The colours are drawn to be told apart, not matched to a maker's product.
- **Furnish it.** Press **Furnish** while walking or on the plan and add a desk, a sofa, shelves, a toilet: sixteen things in all, each at its usual size, which you can change. From inside, the thing goes where you look or point, its back to a wall that is near, and a click puts it down; R or the mouse wheel turns it. On the plan it finds a good place by itself, and you drag it on from there, or use the arrow keys. Nothing ends up in a wall, a door or another thing, a chair goes under a desk, and whoever walks goes round what you put there. A small object of your own, up to 0.8 m high, stands on the desk, the shelf or the window sill that you look at or drag it over, and goes along when that is moved, turned or taken out. The list begins with the objects you made on the Objects page: one that has no real size yet asks for its height first. **Bring in a .glb** takes any other 3D model, at the size its file gives. A model with very many triangles stands in the building with about 30,000 of them, so that a room full of such things can still be walked through. The building keeps the model's name, size and place; the file itself stays in your browser, so somebody else sees a plain box there until they bring in the same file. Furniture goes into the `.ifc` as boxes under its own name, and a model of your own with its own shape, simplified to about 3,000 triangles and in one colour; into the `.glb` as it looks, and into the `.xlsx` as a list, room by room. The Revit add-in does not build it.
- **See a room like a photograph.** Press **Imagined look** while walking and **Paint this room**, or the whole floor. An image model paints over pictures that the app takes of the room, and what it painted is laid on the walls, the floor and the furniture point by point, so it stays where it is while you walk about, in a headset too. **Next picture** goes from one place where a picture was taken to the next (the P key, X or the square on a controller, a stick pressed in on a headset's). The model may paint; it may not build. Every picture is measured, and where a wall moved, or a door or a chair was made up, that part of it is not used. In a painted room **Paint more** brings back what it takes to paint. **Plain** and **Imagined** switch between the two (the I key, Y or the triangle on a controller, the grip in a headset), and a yellow label says what is made up as long as it is seen. It runs on your own computer, free, and takes about four minutes for a meeting room; [A realistic look](#a-realistic-look) says how to start it. To see it without a painter, press **Walk through the finished clinic** beside the view: the rooms of the demo clinic come painted, also on the public site, and are loaded only when you ask for them. The assistant can show them plain or imagined too, and says what is made up.
- **Save a walk as a film.** Press **Film** while walking, for somebody who will not open a 3D view: a tour of the floor or of the whole building, one room, the way from here to any room, or your own walk until you stop. The view goes from room to room at a visitor's pace, looks round in each, and the browser writes it into a video file (`.mp4`, 30 pictures a second). The name of the room stands in the picture, and where a room is seen in its imagined look the film says so, all the time it is seen. Nothing is sent anywhere. Every picture is drawn and written before the next one, so a slow computer makes the same smooth film; it only takes longer than the film lasts, where a quick one takes less.
- **For Revit.** The `.ifc` download is IFC2X3, the open building-model format Revit links and opens. It carries what a Revit user sets out from: storeys at their levels, walls along their centrelines with a wall type per thickness (exterior and interior apart), doors and windows sitting in holes in their walls (with the drawing's tag, and for a door its hinge side and swing), floor slabs, the flat roof, the rooms (number, name and area) and the grid lines. Stairs, furniture, the parapet, the ground and colours go in too, each as its own kind of IFC element, and each can be switched off under **Files**, *What goes into the .ifc file* (the ground is off until you ask for it). Furniture is plain boxes, a model of your own has its own shape, and the materials of furniture are the app's choice, not the drawing's. Of the rooms' surfaces only those that somebody chose go in. `tools/to_ifc.py` writes it with IfcOpenShell, on this machine, for free. Tested in Revit 2026.5 on 21 and 22 Nov 2026 with four buildings, up to twelve storeys: each opens as real Revit walls with their doors and windows in them and levels at the right heights. With the current grid, the house over a basement and the twelve-storey building each show one grid per line through every floor, and the house, linked into another project, gives its levels and grids to Copy/Monitor, which keeps watching them. On 27 Dec 2026 the same Revit opened the demo clinic and the six samples with their stairs, furniture and pitched roofs, and on 28 Dec a room with two mugs, a model from the Objects page, on its table, and a pitched roof and those mugs in IFC4 too. Parapets come in as walls, and railings, stairs, furniture, the roof and the ground each as Revit's own kind; a toilet is a generic model. The colours hold, on the walls Revit builds for itself too. In the clinic, linked, each room has its number, name and area. Revit keeps warnings about them: a room's edge from the file lies on the wall beside it. Not yet tried in anyone else's Revit.
- **As your own Revit elements.** What comes in by `.ifc` is awkward to change. The add-in in `revit/` builds the same numbers in the project you have open, out of Revit's own parts: levels with their plans, grid lines, walls with a type per thickness, floors, rooms with their names and numbers, and doors and windows made from the families your project has, at the drawing's sizes, hung as they are drawn. Each part's Comments say on which sheet it was read and where. One Undo takes it all out, and what could not be made is listed. It does not make stairs, furniture or a pitched roof, and a double door needs a double door family in the project. Press **Revit add-in .json** for the file it reads. [How to put it in](#the-revit-add-in)
- **For other building programs.** Under *What goes into the .ifc file* you can pick IFC4 in its Reference View, the kind made to be looked at, measured and checked rather than built on. Its walls have their doors and windows already cut out, and carry their length, width and height as quantities. Every file is checked here against that version's own rules and against the parts buildingSMART's definition of the view allows. buildingSMART's own rules, the ones behind its validation service, have been run on 28 files the app writes, in both kinds, and find no error (see [Test it](#test-it)). The service itself, which needs an account, has not been tried.
- **For the owner's handover.** Under **Files**, *Codes and handover*, you pick Uniclass or OmniClass, and every wall, door, window, slab and room gets a code in the `.ifc` file: one for each kind of part, and one by room name where you want it. The usual Uniclass codes are filled in, except for rooms; OmniClass codes you type yourself. **COBie tables** gives floors, rooms, door and window types and every door and window as an `.xlsx`, in COBie 2.4's sheets and columns, with n/a where the drawing says nothing (maker, warranty, serial number). **Choose an IDS file** checks the building's `.ifc` file against a buyer's own requirements and names each part that misses one. Not tried yet: the COBie file in an owner's own system, and an IDS file from a real buyer.
- **For a cost plan.** The `.xlsx` download lists floors, rooms, surfaces, wall types, walls, doors, windows and furniture with their lengths, areas and volumes. The first sheet states the measuring rule for each number, every row says on which PDF page and where on the paper it was drawn, and totals are formulas.
- **When a drawing is issued again.** Read the new issue, then choose the earlier one under **Changes**. The two are laid on each other by their grid letters, and every wall, door and window that is new, gone, moved or resized is listed, drawn on the plan (before dashed, now solid) and given as a spreadsheet with its place on the sheet. Differences under 5 cm are left out. *Try the sample drawing* has a second issue to try it on.
- **When the building is not as it was drawn.** Under **Changes**, open a scan of one floor (`.ply` or `.xyz`, from a phone or a laser scanner). The page finds which way is up and lays the scan on the plan by itself, then lists every wall that stands more than 5 cm from its place (or 3, or 10), is missing, or was never drawn. Take each one into the model or leave it as drawn. The scan stays in the browser. Walls that the scan did not see well enough are counted, not guessed at; curved walls, doors and windows are not compared, and an outside wall seen from one side only is taken to be as thick as drawn. The scan may be of one corridor or a few rooms of a large floor: its place is looked for on the whole plan, and the walls beyond it are not compared. [Three real laser scans](#a-real-building-from-drawing-to-scan) have been tried, none made with a phone yet.
- **Stand in the real building.** Also under **Changes**, open a capture of the place itself: a `.glb`, `.ply` or `.xyz` from a phone app, a drone or a laser scanner. It stands beside the model at its true size, and **Walk** takes you into either. **Measure** puts a tape between two points; when a capture came without a size, type one length you taped on site and it is scaled to that. A capture of the inside can be laid on its floor in the model, by itself or with the buttons. There can be several, and a newer one takes the place of the old without the others being touched. They stay in the browser and go when the page is closed. Tried on four: a house in Tokyo of 25 by 17 m that somebody walked through with an iPhone, a drone's capture of a building of 37 by 52 m, a laser scan of part of [a university floor](#a-real-building-from-drawing-to-scan), and a made-up scan of the clinic. Nobody taped the house for us, but [the city's page on it](https://www.city.edogawa.tokyo.jp/e_bunkazai/bunkazai/toroku/shiseki015.html) says that its grain store is four ken long. A ken is 1.82 m, so that is 7.27 m, and the capture gives about 7.16. A phone leaves holes where it was not pointed.
- **For an energy model.** The `.gbxml` download is Green Building XML 7.03, which energy programs open: every room a closed box that shares its walls and floors with its neighbours, outside and inside surfaces told apart, doors and windows with their areas, turned to the north you set on the plan. It says nothing about materials, since a drawing does not give them. Two energy programs that share nothing open it as it is, with no repair: OpenStudio, where EnergyPlus then runs a whole year on the demo building, and ESP-r, which runs its own year on it.

### Objects (`/objects`)

- **Photo to 3D.** Drop in a photo of one object, a JPG of up to 50 MB or a PNG or WebP of up to 10 MB. You get a textured 3D model as a GLB file (a single-file 3D format that most 3D tools open). Before a JPG is sent it is turned the right way up and made no larger than 2048 pixels, and what the camera noted in it, such as the place, is left out.
- **Several photos of one object.** From one photo the back is a guess. **Add a side** takes up to three more photos of the same object, and TRELLIS v1, the only one of the models that reads several, then uses them all.
- **Description to 3D.** Describe one object in up to 500 characters. Your words first become a picture, and you check it before any 3D work starts. If the picture does not match, make another. If it does, it goes through the same path as a photo.
- **Choose the picture model.** Z-Image Turbo (the default, on your own Modal GPU) or FLUX.1 [dev] (hosted by NVIDIA).
- **Choose the 3D model.** TRELLIS.2 (the default), TRELLIS v1 or Hunyuan3D-2.1, each on its own GPU, so you can compare them on the same picture. A model whose address is not set up answers with an error; it never falls back to TRELLIS.2 quietly, so a comparison never compares TRELLIS.2 with itself.
- **Draft or High** (TRELLIS.2 only). Draft is the everyday setting. High uses TRELLIS.2's finest pass and Microsoft's example export settings (1,000,000 faces and 4096 px textures, against 300,000 faces and 2048 px for Draft): finer detail, about 3 times the time and file size.
- **Inspect.** Turn and zoom; beside the view, turntable (a slow automatic spin), wireframe (shows the triangles the surface is made of), reset view. A line under the view shows the model's proportions, its triangle count and its file size. The source photo stays pinned beside the model.
- **Give it its real size.** A model made from photos has no size of its own. Measure the object's width, depth or height, type that one number (85, 1.2 m or 2'10"), and the other two follow. The downloaded file is then that big in any 3D program, and opens here at that size again.
- **Put it in the building.** One click puts the object, at its real size, into your hands inside the building that is open on Buildings, where you last stood. Going to Objects and back leaves that building as it was.
- **Keep.** Models stay in this browser until you remove them or clear its data, so download as `.glb` what you want to keep for good. You can also open any `.glb` from your computer. A ready-made sample mug opens without a GPU.
- **Honest waiting.** A clock shows the time spent so far. For TRELLIS.2 the page also shows the usual time window, for a cold GPU or a warm one, instead of a made-up progress bar.

### How it works (`/how-it-works`)

Explains in plain words how a drawing becomes a building and a photo becomes a model, what is measured and what AI does, with every score we have, the poor ones included. Four cursors put the page up as you scroll; **Show it all at once** skips that, and whoever asked their computer for less motion gets the whole page straight away. A test keeps its numbers the same as this file's.

## How it works

```mermaid
flowchart TB
  subgraph PC["Your computer, 127.0.0.1 only"]
    B["Browser: the pages. Buildings from numbers are built here."]
    subgraph NX["Next.js server"]
      GI["API route: /api/generate-image"]
      GM["API route: /api/generate-model"]
      RD["API route: /api/read-drawing"]
    end
    PY["tools/read_drawing.py, run with uv"]
    JD[(".drawings/ job folders")]
  end
  subgraph MD["Modal: NVIDIA L40S GPUs"]
    ZI["zimage: Z-Image Turbo"]
    T2["trellis-3d: TRELLIS.2"]
    T1["trellis1-3d: TRELLIS v1"]
    HY["hunyuan3d-21: Hunyuan3D-2.1"]
  end
  NV["NVIDIA hosted API: FLUX.1 [dev]"]
  CL["Claude API: Claude Opus 5.5"]
  HF["Hugging Face Space microsoft/TRELLIS.2, fallback only"]

  B -->|description| GI
  GI -->|prompt and shared key| ZI
  GI -->|prompt and NVIDIA key| NV
  B -->|photo or approved picture| GM
  GM -->|image and shared key| T2
  GM -->|image and shared key| T1
  GM -->|image and shared key| HY
  GM -.->|only if no TRELLIS.2 address is set| HF
  B -->|PDF or DXF drawing set| RD
  RD -->|starts| PY
  RD -->|reads progress| JD
  PY -->|writes progress, building, check pictures| JD
  PY -->|page and floor pictures| CL
```

The browser only ever talks to the app's own server, through its API routes (small server functions the pages call). The server, and the reader script it starts on the same computer, hold every key and make every outside call, so no key reaches the browser.

### A photo becomes a model (TRELLIS.2)

1. **Read the photo.** The background is cut away (BiRefNet), then Meta's DINOv3 vision model turns the photo into features: numbers that describe what is in it.
2. **Block out.** The model decides which cells of a coarse 3D grid the object fills, like massing blocks on an architect's site model.
3. **Detail.** Inside those cells it adds the fine shape and the surface colour.
4. **Export.** The result becomes a triangle mesh (a surface made of many small triangles) with a painted texture, saved as one `.glb` file.

TRELLIS v1 follows the same idea with Meta's older DINOv2 as its reader. Hunyuan3D-2.1 works in two stages: it makes the shape first, then paints it from several generated views.

### A description becomes a model

Your words, plus a fixed instruction asking for one whole object on a plain white background, become a picture. You approve the picture, and it then takes the photo path above. The app does not use a text-to-3D model directly: Microsoft's TRELLIS README recommends this picture-first route, and in this project's tests the text model dropped material words (a concrete tower came out as timber).

### A drawing becomes a building

The reader is one Python script, `tools/read_drawing.py`. The app starts it in the background for each upload and polls its progress.

A DXF is first laid out as PDF pages (`tools/dxf_sheets.py`): each paper sheet that shows the model, and the model itself. From there on it is read like any other set.

1. **Sort the pages.** The sheets' own titles and grid bubbles say what most pages are, on this computer and for free. Claude, or the model you give the `sort` job, sees a small picture of only those pages that their words do not settle, and of every page when no plan was found that way. Before you choose floors, the page lists what each other page was taken for, and you can say that one of them has a floor plan. On the office set used for the scores, this finds the same 12 plans as Claude did, and 4 of its 14 pages are still shown to the model.
2. **Find each floor (no AI).** From the PDF's text layer (the real, selectable text inside a PDF, as opposed to a picture of text) it finds the grid bubbles (the lettered and numbered circles at the ends of the structural grid lines) and the dimension numbers written between them, and measures the scale from those. The scale written on the sheet (`1:100 at A1`, `1/8" = 1'-0"`) is used only when nothing can be measured, and the page then says so. Lines put in between later (B.1, A') are read too. A plan drawn at an angle on its sheet is turned until its grid is straight. A building with no grid at all is measured from its dimension lines and placed by the outer faces of its left and bottom walls (the sheet's printed frame is left out, and a plan whose name stands only in the title block is found by its walls); with several floors, that is listed as something to check. It also reads each floor's level mark, such as +2.80.
   - **Heights.** Sections and elevations mark the level of each storey (`5.100 (1F)`, `+3.20 FIRST FLOOR`). `tools/levels.py` reads those marks and gives each floor its level and its height, up to the roof. Where they mark the eaves and the ridge, the sloping lines between give a pitched roof: how steep a slope is says how wide a wing it covers, and with that which way its ridge runs. Two drawings that disagree are listed, and the plan's own mark is kept. On an elevation the marks also give the scale upwards, so a window or a door found there gets its real sill and head, if the schedule does not already give them. It is found by its place along the wall, so two windows of one width may have two heights, or else by its width when all of that width are alike.
   - **Words that are shapes.** Many programs export text as outlines, so the file holds no text at all. A small text recogniser (PP-OCRv6, about 30 MB, installed with the reader) then reads every page on this computer, in 5 to 20 seconds a page, or up to two minutes for a full-size sheet that is a picture (`tools/see_text.py`). When a set would take longer than one file is given (20 minutes of processor time), it says so after the first pages. A misread digit would make a building of the wrong size, so the numbers are believed only when a row of dimensions adds up to the total written beside it, at the scale measured. Otherwise the floor is left out and the page says which sum failed. Room names and tags have no such check, and are listed as something to look at.
   - **Scans.** A page that is one big picture is levelled first: turned straight, also when it was fed in sideways or upside down, its folds and shadows evened out, its specks taken off. Then its lines are traced (`tools/scans.py`), its words are recognised as above, and from there on it is read like any other drawing. Old drawings made by hand black in the walls they cut through, or hatch them, so on a scan that ink counts as well as the lines; their size comes from the scale bar. A scan too coarse to read is refused. Every wall, door and window from a scan is marked to be checked.
3. **Wait for you.** The page lists the floors found, with an estimated price, and waits for you to choose, for as long as you like. Nothing costly starts unseen.
4. **Walls, doors and windows.** One Claude reading per floor, given the floor's picture plus the measured grid and scale.
5. **How doors open, and their sizes (no AI).** The hinge and the side a door opens to come from its swing, the quarter circle drawn beside it. A tag next to a door or window, such as D4, is looked up in the door or window schedule (a ruled table of tags and sizes, or each door and window drawn with its size written along it), and the schedule's sizes win. A schedule that was put on its page as a photo or a scan is traced and recognised like a scanned sheet, in about 10 seconds, and every size taken from it is listed to be checked. The page lists where the two disagree, and tags with no door or window beside them. A door with no swing drawn is marked as not known, never guessed.
5. **Furniture and fittings.** A second Claude reading per floor, given the walls already read, the drawing's tags and the legend pages.
6. **Stack and check.** The floors are stacked by their levels into one building, with the grid lines measured in step 2, and each reading is drawn over its plan as a check picture.

Steps 4 and 5 run on four floors at a time.

## The models

The models that make objects and pictures of them run on NVIDIA L40S GPUs on Modal, one app per model, deployed from the `*_modal.py` files in this repository.

| Model | By | What it does here | Where it runs | Licence |
|---|---|---|---|---|
| [TRELLIS.2](https://huggingface.co/microsoft/TRELLIS.2-4B) ([code](https://github.com/microsoft/TRELLIS.2)) | Microsoft | Photo to 3D, the default | Modal (`trellis_modal.py`) | MIT, but the two NVIDIA libraries it runs on are for research only |
| [DINOv3](https://huggingface.co/facebook/dinov3-vitl16-pretrain-lvd1689m) | Meta | Reads the photo for TRELLIS.2. Gated: you must request access | Inside the TRELLIS.2 app | DINOv3 License |
| [BiRefNet](https://huggingface.co/ZhengPeng7/BiRefNet) | ZhengPeng7 (Hugging Face) | Cuts the background away for TRELLIS.2 | Inside the TRELLIS.2 app | MIT |
| [TRELLIS v1](https://huggingface.co/microsoft/TRELLIS-image-large) ([code](https://github.com/microsoft/TRELLIS)) | Microsoft | Photo to 3D, for comparison | Modal (`trellis1_modal.py`) | MIT, but two libraries it runs on are for research only |
| [DINOv2](https://github.com/facebookresearch/dinov2) | Meta | Reads the photo for TRELLIS v1 | Inside the TRELLIS v1 app | Apache 2.0 |
| [Hunyuan3D-2.1](https://huggingface.co/tencent/Hunyuan3D-2.1) ([code](https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1)) | Tencent | Photo to 3D with physically based textures (they describe how the surface reflects light, not only its colour), for comparison | Modal (`hunyuan3d_modal.py`) | Tencent's own; not for the EU, the UK or South Korea |
| [Z-Image Turbo](https://huggingface.co/Tongyi-MAI/Z-Image-Turbo) | Alibaba (Tongyi) | Description to picture, the default | Modal (`zimage_modal.py`) | Apache 2.0 |
| [FLUX.1 [dev]](https://huggingface.co/black-forest-labs/FLUX.1-dev) | Black Forest Labs | Description to picture, the second choice | NVIDIA's hosted API | Non-commercial |
| [FLUX.2 [klein] 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B) | Black Forest Labs | Paints rooms for the imagined look | Your own computer (`tools/paint_here.py`) or Modal (`klein_modal.py`) | Apache 2.0 |
| [Claude Opus 5.5](https://platform.claude.com/docs/en/about-claude/models/overview) | Anthropic | Reads drawing sets into buildings | Claude API, called from `tools/read_drawing.py` | See its terms of use |

Helpers also downloaded by the apps: [rembg](https://github.com/danielgatis/rembg) with its u2net model (background removal for TRELLIS v1 and Hunyuan3D-2.1), [DINOv2 giant](https://huggingface.co/facebook/dinov2-giant) and [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) (for Hunyuan3D-2.1).

**Before any paid use, read [LICENCES.md](LICENCES.md).** It lists every model, library, font and picture with what its licence allows. In short: nothing was found on the buildings side that forbids it, and the objects side holds parts that do. No lawyer has checked it.

Z-Image Turbo is the default picture model because, in a small test on 17 Nov 2026, it kept the materials named in the descriptions better than FLUX.1 [dev] did (FLUX turned a chair's steel legs into wood).

`trellis1_modal.py` also holds TRELLIS text-xlarge, a direct text-to-3D model. The pages no longer use it (see [Limitations](#limitations)).

## Set it up from scratch

The steps that run on a GPU cost the most. The build and download steps run on CPU machines (ordinary processors), which cost far less.

### 1. What you need

- **macOS or Linux.** Developed on macOS. The app cancels a drawing reading with a Unix process signal, which Windows lacks, so on Windows use WSL (Windows Subsystem for Linux).
- **Node.js through nvm** (a tool that installs and switches Node versions). The project pins Node 26, the current long-term-support (LTS) release, in `.nvmrc`; Next.js 16 needs Node 20.9 or later.
- **pnpm** (the package manager this project uses; never npm or npx). Install it from [pnpm.io](https://pnpm.io/installation).
- **uv** (a fast Python tool). The drawing reader runs through it, and it is an easy way to install the Modal command line tool. Install it from [docs.astral.sh/uv](https://docs.astral.sh/uv/).
- **A Modal account** ([modal.com](https://modal.com)), where the GPU apps run.
- **A Hugging Face account** ([huggingface.co](https://huggingface.co)), to download the gated DINOv3 weights.
- **An NVIDIA API key** from [build.nvidia.com](https://build.nvidia.com), only if you want FLUX.1 [dev] pictures.
- **An Anthropic API key** from the [Claude Console](https://platform.claude.com), only if you want to read drawings.

### 2. Get the code and the JavaScript packages

```bash
git clone https://github.com/ElikplimSunu/model-shop.git
cd model-shop
nvm install   # reads .nvmrc
nvm use
pnpm install
```

### 3. Install the Modal command line tool and log in

```bash
uv tool install "modal>=1.7,<2"
modal setup
```

`modal setup` opens your browser and saves a Modal token (the login for the command line tool) on your computer.

### 4. Get access to DINOv3 and make a Hugging Face token

TRELLIS.2 reads photos with Meta's gated model [`facebook/dinov3-vitl16-pretrain-lvd1689m`](https://huggingface.co/facebook/dinov3-vitl16-pretrain-lvd1689m). Sign in to Hugging Face, open that page and request access. Meta approves requests by hand, so this can take a while. Then create a read token in your Hugging Face settings.

The other models download without a token.

### 5. Create the shared secret on Modal

Every Modal app has web endpoints (web addresses that accept requests), and each one checks one shared key before it does any work. Pick a long random string as that key, for example with `openssl rand -hex 32`. Store it, with your Hugging Face token, in a Modal secret (Modal's encrypted store for keys) named `trellis-3d`:

```bash
modal secret create trellis-3d API_KEY=<your-random-key> HF_TOKEN=<your-hugging-face-read-token>
```

- `API_KEY` is checked by every web endpoint of all four apps.
- `HF_TOKEN` is used only by the TRELLIS.2 weight download.

Keep the same random key for step 7: the app sends it as `MODAL_TRELLIS_KEY`.

### 6. Build and deploy the GPU apps

Each app has three kinds of command. `check_imports` builds the app's software image and checks that its libraries load, on a cheap CPU machine. `download` caches the model weights in a Modal volume (a stored disk the GPU machines share), also on a CPU. `deploy` publishes the app's web endpoints and prints their addresses, which end in `.modal.run`.

**TRELLIS.2** (needed for photos):

```bash
modal run trellis_modal.py::check_imports
modal run trellis_modal.py::download
modal deploy trellis_modal.py
```

The address you need is the one for `generate`.

**Z-Image Turbo** (needed for the default picture model; it has no `check_imports`):

```bash
modal run zimage_modal.py::download
modal deploy zimage_modal.py
```

The address you need is the one for `generate`.

**TRELLIS v1** (optional, for the model picker):

```bash
modal run trellis1_modal.py::check_imports
modal run trellis1_modal.py::download
modal deploy trellis1_modal.py
```

This app has two endpoints. The address you need is the one for `generate_image`; `generate_text` belongs to the unused text model.

**Hunyuan3D-2.1** (optional, for the model picker):

```bash
modal run hunyuan3d_modal.py::check_imports
modal run hunyuan3d_modal.py::download
modal deploy hunyuan3d_modal.py
```

The address you need is the one for `generate`.

Deploying starts no GPU: a GPU starts only when a request with the right key arrives. Also set a spending limit in your Modal workspace settings.

### 7. Point the app at its services

Create a file named `.env.local` in the project folder. Next.js reads it when the server starts, and git ignores it, so your keys never reach the repository. Put one `NAME=value` per line. Restart the server after any change.

| Variable | Needed for | What it holds |
|---|---|---|
| `MODAL_TRELLIS_URL` | Photos with TRELLIS.2 | The `generate` address of `trellis_modal.py`. If it is missing, TRELLIS.2 photos go to the public Hugging Face Space instead (see below). |
| `MODAL_TRELLIS_KEY` | Every Modal call | The same random key you stored as `API_KEY` in step 5. The server sends it with each request. |
| `MODAL_ZIMAGE_URL` | Z-Image Turbo pictures | The `generate` address of `zimage_modal.py`. |
| `NVIDIA_API_KEY` | FLUX.1 [dev] pictures | Your NVIDIA API key. |
| `MODAL_TRELLIS1_URL` | TRELLIS v1 (optional) | The `generate_image` address of `trellis1_modal.py`. |
| `MODAL_HUNYUAN_URL` | Hunyuan3D-2.1 (optional) | The `generate` address of `hunyuan3d_modal.py`. |
| `DRAWING_MODELS` | Optional | Gives some of the drawing reader's jobs to a model server of your own (see Using another model for the drawing reader). |
| `DRAWINGS_AT_ONCE` | Optional | How many uploaded drawings are read at the same time; the others wait in line. Not set: one. |
| `DRAWINGS_KEEP_DAYS` | Optional | Deletes each uploaded drawing, and everything made from it, this many days after its upload. Not set: drawings stay until you delete them. |
| `ANTHROPIC_API_KEY` | Reading drawings | Your Anthropic API key. The server passes it on to the reader script. |
| `MODEL_SHOP_URL`, `MODEL_SHOP_ADMINS`, `OIDC_…`, `SAML_…` | Optional | People sign in with your organization's accounts (see Letting a team in). Not set: whoever is at this computer may do everything. |
| `LOOK_URL`, `LOOK_KEY` | Optional | Who paints the rooms: `http://127.0.0.1:4117` for `tools/paint_here.py`, or the address of `klein_modal.py` with the same key as `MODAL_TRELLIS_KEY` (see [A realistic look](#a-realistic-look)). |
| `LOOK_SIZE` | Optional | How many points across the pictures are that `tools/paint_here.py` paints, from 256 to 1024. Not set: 512. Finer ones look better on the walls, and take longer and more memory. |
| `HF_TOKEN` | Optional | A Hugging Face read token, used only by the Hugging Face Space fallback. |
| `UV_BIN` | Optional | The full path to `uv`, if the server cannot find it on its own. |

A model or picture maker whose variable is missing answers with a message naming that variable; nothing else breaks. A wrong or missing `MODAL_TRELLIS_KEY` shows up as a 401 (not allowed) error from Modal.

**Without Modal.** If `MODAL_TRELLIS_URL` is not set, TRELLIS.2 photos go to Microsoft's public `microsoft/TRELLIS.2` Space (a demo app hosted on Hugging Face) (add `HF_TOKEN` to use your own account's quota). Its free quota is small, Draft and High do not apply there, and this path was not checked for this README.

## Run it

For everyday use, build once and start:

```bash
pnpm run build
pnpm run start
```

While changing the code, use the development server instead, which reloads on every save:

```bash
pnpm run dev
```

Both listen on [http://127.0.0.1:3000](http://127.0.0.1:3000), on this computer only.

- **First try, no GPU:** on the Objects page, open the sample mug.
- **Cold and warm.** Each model's GPU shuts down after 60 seconds without work. The first job after a pause starts cold and takes minutes; jobs right after it start warm. Before a demo, send one photo and one description a few minutes early.
- **One job at a time per model.** Each model keeps at most one GPU running, which handles one job at a time.

### In one container, with no keys and no internet

The buildings side runs from one container image: the app, the drawing reader and the `.ifc` writer, with everything they need inside.

```bash
docker build -t model-shop .
docker run --rm -p 127.0.0.1:3000:3000 -v model-shop-drawings:/app/.drawings model-shop
```

Building the image needs the internet; running it does not. Without a Claude key it offers only the reading with no AI. The Objects page is left out, because its models run on GPUs elsewhere: build with `--build-arg OBJECTS=on` and pass its keys with `--env-file` to have it. Drawings stay in the named volume. Until [sign-in is set up](#letting-a-team-in) anyone who reaches the app may do everything, so keep the `127.0.0.1`. On a server, also put a web server that speaks https in front.

`tools/check_container.mjs` starts it with the network shut off and reads the demo set; the checks on every change do the same.

### Letting a team in

On one person's computer the app asks nobody to sign in. To put it on a server, connect it to the accounts your organization already has, with OpenID Connect or SAML (Entra ID, Okta, Google Workspace, Keycloak and others speak one or both). Put these where the app's other settings are (`.env.local`, or `--env-file` for the container):

| Setting | What it holds |
|---|---|
| `MODEL_SHOP_URL` | The address people open, such as `https://models.example.com`. It must be https, unless it is this computer. |
| `MODEL_SHOP_ADMINS` | Email addresses of the first administrators, with commas between. They stay administrators as long as they stand here. |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | OpenID Connect. Register the app with your provider as a web app, with `<MODEL_SHOP_URL>/api/auth/callback` as its redirect address. |
| `SAML_ENTRY_POINT`, `SAML_CERT`, `SAML_ISSUER` | SAML: your provider's sign-in address, the certificate it signs with, and the name this app goes by there (not set: `MODEL_SHOP_URL`). `<MODEL_SHOP_URL>/api/auth/metadata` is the file your provider asks for. It must sign its assertions and send an email address. |

When only some of these are set, nobody is let in, and the app says which is missing.

Signing in gives nobody access by itself. Each person needs a role in the app, which an administrator gives under their name in the header, **People and roles**, and then a role in each project, given on the Projects page by whoever runs that project:

| Role | In the app | In a project |
|---|---|---|
| View | Sees the projects they were added to | Looks, compares and downloads |
| Edit | Also sends in drawings, and can spend on AI and the GPU | Also corrects, accepts and renames |
| Admin | Everything in every project, the history, and everyone's roles | Also moves and deletes drawings, and says who else is in it |

Whoever sends in a drawing runs its project. A project someone has no role in answers them as if it did not exist. A reading is accepted in the name of whoever is signed in. A role that is taken away stops working at once. A session lasts 12 hours, and the app keeps only its fingerprint. Someone who is switched off at your provider can therefore stay in here for up to 12 hours, unless you also remove them under People and roles. People and roles are kept in `.drawings/people.json`, `.drawings/sessions.json` and `.drawings/projects.json`.

This was tested with identity providers made for the test, which sign their answers as real ones do. It has not been tried with a real provider yet.

Under People and roles, an administrator can also set the most each person may spend on AI and the GPU in 30 days, and sees what each has spent. A drawing counts for whoever sent it in. What would go past the limit is refused before anything is paid, and a reading is stopped before a call that would. While a drawing is being read by AI it counts for all it may cost, and one that is cancelled half way goes on counting for that, because what was under way is not known. A GPU job counts for a round amount ($0.10 to $0.40, in `lib/spending.ts`), not for what the GPU's owner bills. Without a limit, someone with the role Edit can spend freely. Without sign-in there are no people to limit.

### From another program, or an agent

Other programs can send a drawing, follow its reading and fetch the building, its `.ifc` file and the list of what to check. Agents get the same through MCP. Each needs an access key with limits of its own, and no key can spend money on AI unless you allow it an amount:

```bash
node tools/keys.mjs add "Site office"
```

[docs/API.md](docs/API.md) is the manual.

### Running the GPU apps from the command line

Each app can also run a batch of files directly, in one warm GPU container (a short-lived machine Modal starts for the job), with the results saved under `demo/` (ignored by git). These use GPU time.

```bash
modal run trellis_modal.py --images a.png,b.png
modal run trellis1_modal.py --images a.png,b.png            # front.png+left.png+back.png for several photos of one object
modal run hunyuan3d_modal.py --images a.png,b.png
modal run zimage_modal.py --prompts "a red chair|a brass lamp"
```

### When a reading stops half way

Each finished step, each floor and each good answer of a model is kept in the drawing's folder as soon as it is there. After a cancel, a failure or a restart, **Carry on reading** picks up from that point, and **Read the failed floor again** reads that floor alone. Nothing is asked or paid for twice, and floors you have corrected stay as you left them. A new version of the reader starts over, but still uses the answers that were paid for, as long as it would ask the same questions.

### Running the drawing reader from the command line

The page runs the reader for you. To run it by hand, make a job folder that holds the drawing set as `input.pdf` or `input.dxf`, then:

```bash
uv run tools/read_drawing.py <job folder>
```

It needs `ANTHROPIC_API_KEY` in the environment and writes `status.json`, `building.json` and `check-<n>.jpg` into the job folder. Development flags: `--stop-after sort` or `--stop-after find` stops early, `--yes` reads every floor found (without it the reader stops after step 2, and goes on when started again with a `go.json` such as `{"floors": [0, 2]}` in the folder), `--only <names>` reads only the named plans, `--cap <dollars>` changes the spending cap (15 dollars unless you set it), and `--boxes <json>` skips step 1 with plan positions you already know.

### Reading a floor with no AI

`--lines` builds each floor from the drawing's own lines (`tools/read_lines.py`): walls are pairs of parallel lines, doors come from their swings, windows from the glass drawn in the outside walls. It needs no key, costs nothing and takes about two seconds a floor. It reads no furniture. It finds the plans by itself: a floor plan has grid bubbles along two sides and a title that names a storey, while a section or an elevation has bubbles along one. In a set where no plan has a grid, it looks for walls that hang together near such a title. On the office set below, which the rule was written on, that gives the same 12 floors Claude found, and none besides. Of six other real sets we tried it finds plans in two. In one it finds 27, can measure 14 and is certain of none; in the other it finds one and measures it from its dimensions. In the other four, bubbles or titles are not stored as plain text, or there are too many sheets that are only pictures. It then stops and says so.

In the app this is the box **This drawing must not leave this computer**. Nothing is then sent to any AI, and the assistant cannot see the building either.

```bash
uv run --quiet tools/draw_building.py public/samples/clinic.json <job folder>/input.pdf
uv run tools/read_drawing.py <job folder> --lines --yes
```

A second sign is needed before a part counts as sure: a wall is closely hatched, or holds a door, or (on a drawing that does not hatch its walls) meets others at both ends; a door has its swing; a window has its tag. A plain gap in a wall counts as a door in doubt, and where the other doors have swings only if a door tag stands by it. Two bare lines on a drawing that hatches its walls are more often a desk or a stair, so they are left out and kept in a list. Where the windows carry tags, glass without one is left out too, unless lines across the wall close it at both ends as a window is drawn, and then it is to be checked. A tag with no window beside it gets one, of the size its fellows were measured at. A door whose swing stands in no wall that was found is built in a short wall of its own, and both are marked to check: of 95 such doors in a real building, 80 were right. What it could not place is listed as doubtful, never guessed. How good it is, as the mean F1 score of inside walls, doors and windows (1 is perfect):

| Drawings | No AI | Claude pipeline |
|---|---|---|
| The demo clinic, 2 floors, drawn by our own script | 1.00 | not run |
| A real office set, the 2 floors its rules were tuned on | 0.95 | 0.95 |
| The same set, 10 floors it had never seen, scored once | 0.61 | not run |

The 0.61 is from the first version of the rules, the only one those ten floors were unseen for. Since then the rules have been worked on with all twelve floors in view, and today those ten score 0.94. That shows what the rules can do on this building. It is not a clean test, and one building is all it covers.

**Three public buildings by other offices.** On 27 December 2026 it was given drawings from three more offices, all of buildings of the United States government, just as they were downloaded. On the first try it built nothing worth keeping from any of them. The faults were then looked for and mended, so the last column is not a clean test either:

| Drawings | First try | After mending |
|---|---|---|
| [Medical Clinic](https://legacy.wbdg.org/bim/cobie/common-bim-files), 2 floors, CAD PDF: a sample project of the Whole Building Design Guide | No floor plan found | 0.90 and 0.91 |
| [Hospital office building on Ellis Island](https://commons.wikimedia.org/wiki/File:First_Floor_Plan_-_Ellis_Island,_Contagious_Disease_Hospital_Office_Building,_New_York_Harbor,_New_York,_New_York_County,_NY_HABS_NY-6086-M_(sheet_3_of_9).tif), 2 floors, a survey drawing saved only as a picture | No floor plan found | 0.26 and 0.81 |
| [School Age Center](https://mrsi.erdc.dren.mil/cos/hnc/cdcsa/), 1 floor, CAD PDF: a standard design of the US Army Corps of Engineers | Wrong size, 2 of 38 doors | Right size, every room inside the outline, 29 of 38 doors in their place, all 17 windows and one that is not there; counted by eye, not scored |

On Ellis Island floorboards are taken for walls, and the outside wall for a thin line. The answers for that building were drawn over the picture by Claude, and nobody else has checked them.

**The clinic against its designers' own model.** The people who drew the clinic also published it as a digital model (`.ifc`), so here the answers are neither ours nor an AI's. `tools/score_ifc.py` lays a reading over such a model and tells what is missed, what is not there and how far off the rest is:

| Floor | Walls | Doors | Windows | Wall missed | Wall that is not there | Doors and windows missed | Not there | Half within, 95% within |
|---|---|---|---|---|---|---|---|---|
| First | 0.92 | 0.92 | 0.82 | 171 of 1,431 m | 38 m | 17 of 176 | 15 | 19 mm, 65 mm |
| Second | 0.92 | 0.96 | 0.95 | 116 of 1,095 m | 44 m | 5 of 132 | 6 | 33 mm, 130 mm |

More than half of the wall it misses is the thin lining in front of another wall; the rest is a lift shaft and the walls of the stairs. The drawing and the model are not quite the same building either: two curved walls and a double door on each floor differ, and three windows are drawn that the model does not have. The rules were mended with this clinic in view, so expect less elsewhere.

**Old buildings drawn by hand.** The Historic American Buildings Survey has measured old buildings since 1933, and the Library of Congress publishes its sheets as scans: ink on paper, lettered by hand, with no grid. Eight sets were used to write the rules for such sheets. Then, on the same day, five more were read once, before anything was changed for them:

| Survey sheet | First try | After mending |
|---|---|---|
| [Captain Sheldon House](https://www.loc.gov/item/ct0131/), Connecticut | 0.78 | 0.81 |
| [Union Wharf](https://www.loc.gov/item/me0031/), Maine | No floor plan found | 0.77 |
| [Field-Pacheco Complex](https://www.loc.gov/item/tx0101/), Texas | Not finished in the time we gave it | 0.77 |
| [Kent Healy House](https://www.loc.gov/item/ct0053/), Connecticut | No floor plan found | 0.73 |
| [Newport Steam Factory](https://www.loc.gov/item/ri0066/), Rhode Island | No floor plan found | 0.47 |

Measured in millimetres after mending, half of the wall that was found lies within 25 mm of its place and 95% within 100 mm. The middle of a door or window that was found is off by at most 53 mm for half of them and 367 mm for 95%. Set by set:

| Survey sheet | Walls: half within, 95% within | Wall missed | Wall that is not there | Doors and windows, the middle: half within, 95% within | Missed | Not there |
|---|---|---|---|---|---|---|
| Captain Sheldon House | 46 mm, 101 mm | 19 of 117 m | 6 m | 88 mm, 463 mm | 5 of 40 | 7 |
| Union Wharf | 17 mm, 65 mm | 0 of 98 m | 0 m | 58 mm, 117 mm | 4 of 11 | 4 |
| Field-Pacheco Complex | 6 mm, 100 mm | 2 of 120 m | 0 m | 42 mm, 90 mm | 8 of 24 | 0 |
| Kent Healy House | 28 mm, 144 mm | 17 of 100 m | 8 m | 37 mm, 169 mm | 8 of 31 | 7 |
| Newport Steam Factory | 48 mm, 127 mm | 71 of 122 m | 187 m | 309 mm, 372 mm | 12 of 27 | 0 |

Their widths are off by at most 35 mm for half of them and 477 mm for 95%. A door or window counts as found within 0.5 m of its place, and a wall within 0.2 m. What is further off is counted as missed and as not there, so no distance in the table can be larger than that.

So on a sheet it has never seen, expect no floor more often than a good one. Each score is for one floor. The answers were drawn over the scans by Claude before it saw any reading, and nobody has checked them. In Newport the planks of the floor are still taken for walls. Of the eight sets it was made with, two floors of the [Tate House](https://www.loc.gov/item/me0030/) score 0.88 and 0.91. On [Dumbarton House](https://www.loc.gov/item/dc0413/) both round ends come out as the curved walls they are. [Kingscote](https://www.loc.gov/item/ri0060/) comes out as half a floor, and the page says that something is missing.

**How far to trust "sure".** On all 12 floors of the office set, 438 of the 454 parts marked sure were right (96%), against 49 of the 67 walls marked in doubt (73%). Of 181 pairs of lines left out, 34 were walls after all. The rules were written with these floors in view, so expect less on another office's drawings.

### A real building, from drawing to scan

The [SLABIM](https://huggingface.co/datasets/BobH62/SLABIM) dataset of the Hong Kong University of Science and Technology holds the main building of its campus three times over: as CAD drawings (DXF), as a digital model, and as laser scans made by walking through it. That gives us what we did not have before: answers that neither we nor an AI wrote, and real scans. Its makers [publish it as open source](https://arxiv.org/abs/2502.16856) but name no licence, so none of it is in this repository; it was only used to measure.

**The drawings.** A floor of this building is more than 300 m long, with hundreds of doors. The reader was given three floors, with no AI, and what it built was laid over the building's own digital model:

| Floor | Walls | Doors | Walls, first try | Doors, first try |
|---|---|---|---|---|
| Third, the part whose doors are in the model | 0.93 | 0.93 | 0.93 | 0.90 |
| Fourth, the part that is in the model | 0.92 | 0.94 | 0.93 | 0.88 |
| Fifth | 0.92 | 0.93 | 0.92 | 0.87 |

These are F1 scores (1 is perfect). A wall counts within 10 cm of its place, a door within 80 cm. Of the walls it built, 96 to 99% are there; it misses 11 to 13%, mostly a wing that curves away at an angle. The fourth floor was open while the reader learned to open such files, because it could not at first: the plan has no title and its words are written with several fonts in one line. The rules for walls and doors were not touched for it. The third and fifth floors were read once, and then again after two mends: round columns had been taken for the swings of doors, and a door whose swing stands in no wall was only listed. It is now built, in a short wall of its own and marked to check, because of the 95 such doors in these parts 80 were right. On the whole third floor the doors score far lower, because the model has none in the southern half of it. A floor takes about three minutes; before this work it took too long to be of any use.

**The scans.** Three scans, each of part of a floor, were laid on the building read from the drawings. One of them was also opened as a capture: it stands beside the model of its own floor at its own size, and one press lays it in its place. The page was not told where they belong. All three found their place, within 1 to 4 cm of where the university puts them, and 71 to 82% of what stands in them lies on a drawn wall. The rest is lockers, columns and glass.

| Scan | Lies on drawn walls | Walls that stand elsewhere |
|---|---|---|
| Fourth floor, region 3 | 80% | 3, by 6 to 16 cm |
| Fourth floor, region 2 | 71% | 7, by 6 to 16 cm |
| Fifth floor, region 2 | 82% | 1, by 6 cm |

We looked at each of the eleven in the scan, and each is there: mostly walls that were tiled or boxed in after they were drawn. Then two walls were moved in the model, one by 60 cm and one by 12 cm, as if the drawing were wrong. Both were found, at 61 and 10 cm, with no false alarm beside them. The first of these scans was used to write the rules and the second to mend them; the third was laid on its floor for the first time after that, and listed no false wall. No scan of a whole floor and none made with a phone has been tried.

**Printed in layer colours.** Some offices print each layer in its own colour, all in one line weight, so the walls may be pale grey or yellow. When the dark lines make no walls, the reader looks for the colour whose pairs of lines have one thickness over the most metres and have door swings standing in them. On the first real set of this kind it found a first draft of three floors, with most rooms named, but only part of the walls and few doors.

**A benchmark anyone can check.** The office drawings are private, so [benchmark/](benchmark/README.md) holds 72 made-up ones in nine drawing styles, with exact answers and one command that scores any reader. They are easier than real drawings: ours scores 1.00 there, so it no longer tells a good reader from a better one.

On the twelve floors it was worked on with, it now finds 96 of the 101 doors and every window but one. On floors it had never seen it first missed about a third of the doors, and it still takes some ramps, desks and wall finishes for walls. Use it for clean drawings or as a first draft, and check it. The answers it is scored against were checked by hand, but first drafted with Claude's help.

### Reading a DXF

A DXF holds the drawing itself, so three things are better known than from a PDF:

- **Layers.** When the lines on layers named for walls (`A-WALL`, `Partitions`, `MUR`) close the same outside as the whole drawing does, those are taken as the walls, and pairs of lines on other layers are left for you to decide. When they do not, the names are ignored: a layer called WALLS may hold anything.
- **Its unit.** It is a third way to measure the scale, beside the two that read the numbers. A file that names the wrong unit is told by its dimensions. A plan with no dimensions can still be measured.
- **Closed shapes.** A wall drawn as one shape on a wall layer is read as its separate faces.

A DWG is a closed format, and the libraries that read it have licences that do not fit this project. Save it as a DXF: in AutoCAD, Save As and choose DXF, or type `DXFOUT`; without AutoCAD, the free ODA File Converter does it. Drawings that a file only points to (external references) are not in it, and the log names them: bind them first. Colours, pictures and 3D bodies are not drawn.

`tools/test_dxf.py` draws the same buildings as a PDF and as a DXF and wants the same building back, also from files with wrong layer names, a wrong unit, paper sheets, blocks and no dimensions. It also draws one the way a real one turned out to be: a plan with no title, words with several fonts in one line, round columns, and areas filled with colour. The first real DXF files tried are those of [a university building](#a-real-building-from-drawing-to-scan).

### A realistic look

The plain walk shows what the drawing says, and nothing else. To show somebody how a room could feel, an image model can paint it, with the walls, doors and windows held where they are.

**On your own computer, free.** It needs no graphics card, about 10 GB of free memory and 5 GB of disk. In one window:

```bash
uv run tools/paint_here.py
```

The first time it fetches the model, 4.4 GB. When it says *The model is ready*, put `LOOK_URL=http://127.0.0.1:4117` into `.env.local` and start the app. Nothing leaves the computer. It was tried on Linux with an ordinary server processor (4 cores), where a picture takes 40 to 75 seconds, or 70 to 120 with `LOOK_SIZE=640`, as the demo clinic was painted. A room is seen from four to nine places, and with those painted again it came to eight pictures on average, so about 8 minutes, or 13 at the finer size; a Mac has not been tried yet.

**On a rented graphics card.** `klein_modal.py` holds the same model for Modal, with pictures twice as wide. Deploy it as its first lines say, then set `LOOK_URL` to its address and `LOOK_KEY` to your key. The page shows the most that a room can cost before you press the button (3 cents a picture), and it counts against what each person may spend. Its web side was tried with a stand-in for the model. It has not run on Modal yet, so the time and the true cost are not known.

Any other program that answers `POST /v1/images/edits` as OpenAI's API does can take their place.

**How it is held to the building.**

1. The app looks for the fewest places from which all of a room is seen, and takes a square picture from each. With every picture it keeps, point by point, how far away the surface is, which way it faces and whether it is wall, window, glass or furniture.
2. The model is told what is in that picture, counted from the building's own numbers ("one window, two desks, one door with a handle on the left"), what the surfaces are made of, and that there is nothing else. It is also told where those things are that it would otherwise paint twice or leave out: a door that stands open, in the room or into the next one, a chair that the edge of the picture cuts, a row of chairs far away, a floor that is open for the stairs. Of a thing that is nearly all outside of the picture it is told nothing: for the corner of a toilet it paints a whole one.
3. The painted picture is measured. At least nine tenths of the building's lines (corners, the edges of openings, where walls meet floor and ceiling) must be within 1.2% of the picture's width of where they belong. No window or door may be missing: of each one alone, at least half of its outline must be there to see, in its place, and no piece of furniture may vanish. An open door has to stay a door: it may not be painted as an opening, as the wall behind it, narrower than it is, or as two. No upright line longer than 90 cm may appear on a bare wall, or longer than 1.2 m if it is faint, nothing larger than 0.06 m² may stand where the drawing has nothing, before a wall, on the floor or before the side of a desk, going by brightness and by colour (only the leaves of a drawn plant may hang further out, and no leaves may show anywhere else), and no piece of furniture may outgrow itself by more than 45%, as happens when four chairs are painted for a row of six. A picture that fails is painted again, twice at most. If none of the three is right, what is right in the best of them is still used, as long as that is half of it: a window that was painted as a door at the far end does not make the floor at your feet wrong. What is wrong is cut out with some room round it, and a wall of which more than 30% is wrong is cut out whole.
4. What is left is pulled straight, so that its lines lie on the true ones, and is given the same daylight as all the others, going by its walls: several pictures become one room, and two rooms look like one building.
5. Then it is laid on the room. The room is unfolded on to a sheet, wall by wall and thing by thing, and every point of the sheet takes its colour from the pictures that show just that point and nothing before it, most from the one that saw it best. Close behind the outline of something that stands in front, and on the wall round a doorway or a window, a picture says nothing: a painter draws those edges a little wide, or adds a frame. Nor does it on the handles that were painted on a door: the door has its own, and the painted ones are seldom just behind it. Where two pictures differ in brightness they are evened out, so there is no step between them. Folded back, the sheet has at least 90 points to a metre, or as many as the graphics card allows, and the edges are the model's own, so nothing smears when you walk round a chair. Where no picture shows anything you see the plain room (a door in the colour of the doors that were painted), with its shades, in the light and the colour of what was painted beside it, and with its joints as faint as the painter made them. The arithmetic for that is done beside the page, so whoever walks walks on while the rooms round about get their paint, the nearest first.

**How well that works.** Tried on the whole demo clinic with the page's own button: 18 rooms on two floors, seen from 95 places.

| | |
|---|---|
| Good at the first try | 48 of 95 |
| Good after two or three tries | 21 more, so 69 of 95 |
| Used without the part that is wrong | 20 more, 53 to 98% of each: a chair too many before a desk, a door at the far end that is not there |
| Still plain after three tries | 6: one along the corridor on the ground floor, five from close by in the three small WCs |
| Lines in place, in the 89 that are used | 90 to 100%, all of them in 63 |
| Pictures turned away, in whole or in part | 78 of 147: for an upright line that is not there (42), a window, door or piece of furniture that is gone (34), lines that are off or too faint (32), a thing that is not there (21); many for two of these |
| Wrong things let through, by eye | one that we see in the 89: half a washbasin at the edge of a picture. The pictures of that wall from elsewhere are laid over most of it |
| Pictures of another place in the building taken for the right one | 0 of 412 |

The check was sharpened on these very pictures, so expect it to do a little worse on another building. All 89 are in `public/samples/clinic-look`, and **Walk through the finished clinic** on the page for buildings opens them.

What the model does badly: it likes to add a chair or a desk to an empty floor, leaves out small chairs far away, paints other chairs than the ones that were drawn, and makes door frames wider than they are. In a style of your own words the first picture sets the daylight for the rest. What it paints on a wall or through a window is made up, always, and so is what one sees through a doorway or down a stairwell: that belongs to another room, and is not measured. So is every material that you did not choose under **Surfaces**. The numbers are from one small building with the model named above; `lib/look.ts` holds the limits, and `lib/look.test.ts` tries them on pictures that are right and wrong on purpose.

### Using another model for the drawing reader

The reader gives an AI model three jobs: `sort` (which pages hold floor plans), `walls` (outline, walls, doors and windows) and `furniture`. Claude does all three unless you say otherwise. `DRAWING_MODELS`, in the environment or in `.env.local`, gives any of them to a model server of your own that speaks the OpenAI chat format, as llama-server, vLLM and Ollama do:

```bash
DRAWING_MODELS="walls=http://127.0.0.1:8080/v1#model-name,furniture=http://127.0.0.1:8080/v1#model-name"
```

A job given away costs nothing here, and its pictures go only to that server. With all three given away, no Anthropic key is needed and nothing goes to Claude. Expect worse readings: on the two floors we tried, small open models asked for a whole floor at once scored 0.33 and 0.16 where Claude scored 0.97.

Sorting pages is the one job a small model did well. Qwen3-VL-4B, squeezed to 4 bits and run on four processor cores with no graphics card, looked at 34 made-up sheets: it found all 10 floor plans, took none of the other 24 for one, and drew a box round each plan that held at least 92% of it. It took about a minute a sheet. Then it was asked about real sheets: of the 51 in twelve old building surveys, the 23 that their own words leave open. It found both floor plans among them and took none of the other 21 for one, at about 100 seconds a sheet. What those pages hold was noted by eye beforehand, by Claude. Then came the office set used for the scores, on a Mac's own graphics chip. It found the 12 floor plans in both of two passes, took none of eight other sheets for one, and needed 2 to 12 seconds a sheet. In one pass 11 of its 12 boxes held at least 99% of the plan, in the other 9. The first try came to nothing, because the model calls the only sheet it is shown number 1, whatever its number: the reader now allows for that. Asked single questions about a wall or a door, it and its larger brother (8B) were right two times out of three, which is not enough to correct what is measured from the lines.

**A team of small models, tried and put aside.** The idea was that code measures and proposes, a small model answers one narrow question about one small picture (is this strip a wall? is there a door in it?), and a plain check accepts or refuses. We tested it in two steps:

- *The questions alone.* 240 of them, about our own made-up drawings, with known answers. Vision models that run on a laptop were right on 125 (Qwen3-VL-2B) and 162 (4B); the 8B did no better than the 4B. A very small network of our own, taught in ten minutes on one processor with nothing but plans that our own code had drawn, was right on 238.
- *Whole floors of a building nobody tuned on*, the university building above. Here the same network made the reading worse on every floor, in each of its three trainings: 0.86 to 0.90 for walls and doors together, against 0.91 to 0.92 for the code alone. It refused real doors and walls because they were not drawn as ours are. The 4B was then shown 85 of the 95 doors that the code itself doubted. It called 82 of them a door and three a window, and of the nine that are no door it named eight as one: it refuses nothing, so it helps nothing.

Each part was then switched off in turn. Without the network's say over walls the walls came back to where they were; without its second look at doors that already had a swing, most of the loss was gone. No part of the team earned its place, so none is in the app. What helped was free: of the 95 doors that the code had drawn arcs for but no wall, the network accepted 41 to 47, depending on its training, and 80 are real, so the code now builds them all and marks them to check. That took the three floors from 0.92, 0.91 and 0.91 to 0.93 each.

What still needs a large model: a wall drawn as one line or not as a pair, a wing at an odd angle, a door with no swing, and a scan of a sheet drawn by hand. Claude's score on the university floors is not known, because it was not run there; on two floors of the office set it is 0.95 to 0.97.

### Drawing a building as a CAD PDF

The reader's job backwards: this draws any building's numbers as an A2 drawing set, one sheet a level, with walls, door swings, windows, tags, furniture, grid lines, dimensions in millimetres and level marks. With `how={'views': 'long'}` it adds elevations of the four sides and a section.

```bash
uv run --quiet tools/draw_building.py public/samples/clinic.json clinic.pdf   # or clinic.dxf
```

The building's own numbers are then the exact answers for the drawing, so a reading of it can be scored without checking by hand. It also writes `clinic.boxes.json`, the plan positions for `--boxes`. The clinic is made up, so its drawings are free to share.

### The Revit add-in

For Revit 2025 and 2026. Build it with the [.NET 8 SDK](https://dotnet.microsoft.com/download/dotnet/8.0) on any system, or take the folder for your version out of `revit-add-in`, which every run of the [checks](https://github.com/ElikplimSunu/model-shop/actions/workflows/checks.yml) keeps for three months (you have to be signed in to GitHub):

```bash
dotnet build revit -c Release -o revit-2026                  # for 2025, add -p:Revit=2025
```

Copy `ModelShop.dll` and `ModelShop.addin` to `%APPDATA%\Autodesk\Revit\Addins\2026` and start Revit. It asks once whether to load the add-in, because it is not signed: choose *Always Load*. Open a project, go to **Add-Ins**, press **Build from a drawing** and choose the `.json` file. A new project's own first levels become the building's; in one where something is built already, everything of yours stays as it is.

Tried in Revit 2026.5 on 27 Dec 2026, on the demo clinic and the six samples: the areas of the outside walls, less their openings, are those of the `.ifc` file opened in Revit, but for the house with a round end, where Revit leaves two windows of the `.ifc` uncut. In the clinic, Revit counts the 28 walls, 18 doors and 26 windows of the reading at their sizes, and gives its 18 rooms the areas the app does, within 0.01 m². Neither the clinic nor the two-storey house leaves a warning. Not yet tried in Revit 2025 or on anyone else's computer. The build with `-p:Check=true` works through a list of files by itself and writes down what Revit made of them ([`revit/Check.cs`](revit/Check.cs)).

## The assistant

The **Ask Model Shop** button at the right end of the header on every page opens a chat assistant in a sheet on the right; on screens 1600 px and wider the page narrows beside it. On the Buildings page it reads the building on screen and answers questions about its sizes, draws a new one from your words, switches samples, changes the numbers, lifts the roof, shows single floors, chooses the surfaces of a room ("oak boards in all the offices"), puts furniture in ("four desks and four chairs in 201"), or one of your own objects by its name ("my mug on the desk in 202"; it asks how high it is when nobody has said), and leads you to a room or a door. Asked about the building while another page is open, it opens Buildings itself and goes on there; the chat stays. It can undo its own changes. Ask it about a drawing and it says how far the reading is, what the reader warned of, which page each floor came from, and what to check first and why. It cannot make models from photos, and it cannot start, carry on or stop the reading of a drawing, which can cost money: those stay with the page's own buttons.

It is an open agentic website in the sense of the [Open Agentic Web](https://github.com/cognizant-ai-labs/agentic-web) spec: an agent network described in a file (`public/model_shop.hocon`, built into `public/model_shop.network.json`), a browser runtime that runs it (`public/runtime/`, copied unchanged from that repository's agentify-website skill), and eleven actions the network can take on the page (`public/site-actions.js`). The network has two agents: a guide that talks with the visitor, and a drawings specialist (`drawing_reader`) that the guide calls for anything about a drawing. Each action calls the same code the page's own controls use (`window.ModelShop.page`, set in `app/buildings/page.tsx`), so the assistant follows the page's rules: a building it sends is checked like one typed into the Numbers box, and a refusal changes nothing.

The chat runs in the visitor's browser with the visitor's own AI provider. In **⚙ AI model settings**, select **Connect with Otari** (or another provider and its key). Nothing goes through a Model Shop server, and Model Shop pays for nothing.

After changing the network or the manifest, rebuild and check them:

```bash
node <agentify-website skill folder>/scripts/build_network.mjs public/model_shop.hocon --manifest public/agent-manifest.json
```

The skill folder is `skills/agentify-website` in a clone of the agentic-web repository. The build also writes `public/agent-mcp.json`, `public/.well-known/`, and `action-bridge.html` and `agent-manifest.json` in `public/bridge/`; do not edit those by hand.

**A small free model can do it, on an ordinary computer.** On 2 January 2027 IBM's Granite 4.0 H Tiny (Apache 2.0, a 4.2 GB file) was run with [llama.cpp](https://github.com/ggml-org/llama.cpp) on four processor cores, with no graphics card, and given ten sentences: the flat above, an office for six, a house with two storeys, a clinic, a bungalow with a garage, a school with four classrooms, a studio, a guest house, a dentist and a cabin. All ten were drawn on the first try with every room that was asked for. The areas it told were the ones on the page, and eight of the ten answers carried the link; the other two only spoke of it. Answers took between 18 and 55 seconds. The very first one takes longer, because the model reads its instructions once: 67 and 102 seconds in two runs, and the chat gives up after 90, so ask again. We wrote the page's rules with these ten sentences at hand, so we then gave it five it had never been tried on: a bakery, a house with a garage, a vet, a one-bedroom flat and a hair salon. All five were drawn, four on the first try and the house on the second. The house and the flat had no bathroom, because nobody had said it; the page now adds one and lists it as assumed. To try it:

```bash
llama-server -hf ibm-granite/granite-4.0-h-tiny-GGUF:Q4_K_M --alias granite --jinja --temp 0 -c 16384 --port 8095
```

Then open **⚙ AI model settings**, **Advanced settings**, and enter the address `http://127.0.0.1:8095/v1`, the model `granite` and any word as the key. `--temp 0` matters: with the usual setting the same model sometimes put floors on top that nobody had asked for.

What makes it work is that the model only names rooms and sizes, and the page does the rest. It finds a place for every room. It counts the rooms and floors that were asked for, and sends a plan back when something is missing; if the same mistake comes again, it adds the missing room itself. It puts a flat on one floor, gives a home a kitchen and a bathroom when nobody spoke of them, takes a sofa or a window for what it is and not for a room, and opens the kitchen to the living room when that was said. When the same sentence ends with "take me to the kitchen", it leads the way by itself, because small models like to say that they did so and don't. Whatever the page added or left out is listed under **What was assumed**.

What it can't do yet: a bathroom that belongs to one bedroom gets its door in the hall, unless the model names that door. It sometimes adds side lengths of its own to the right areas: the page's are the true ones. And in a longer chat a model this small now and then repeats its last answer without doing anything. The line under each answer comes from the page and not from the model, so it says what really happened.

### From another website's assistant

The assistant of any other open agentic website can have a building drawn here: a seller of land, say, whose visitor asks what would fit on the plot. It gets each room's area, doors and windows, the outside sizes, what was assumed, and a link that opens the building here to walk through. Its visitor is asked before it contacts us, and pays with their own AI provider, as for everything in such a chat. To let your site do this:

- add `"https://elikplimsunu.github.io/model-shop/model_shop"` to the `tools` of your agent, and the same address with the label `"Model Shop"` to `link_labels` in your `.hocon`;
- add `"https://elikplimsunu.github.io"` to `allowed_peers` in your manifest;
- tell your agent when to ask, such as: "When the visitor wants to see what could be built, call model_shop_model_shop with the rooms and their sizes in one or two sentences, and pass on the link from its answer." The tool's name is made from the address.

Other sites can use one action, `draw_rooms` (`public/bridge/bridge-actions.js`, with its rules from `lib/bridge.ts`). It changes nothing, and it runs in a hidden frame that has no page, so it can't see what anybody does on Model Shop. Its link is made of plain words (`#draw=Cabin/Living+room,5,4;Bedroom,3.5,4`: a name, then each floor's rooms with width and depth), so a language model can hand it on without a mistake, and you can write one by hand. This works from the static copy only: the full app on your own computer has nobody to answer.

### The static copy

The Buildings page, the How it works page and the assistant need no server, so they also work as plain files. That copy is public at **https://elikplimsunu.github.io/model-shop/**. To build it yourself:

```bash
pnpm run build:static
```

This writes the site to `out/`, for serving from the `/model-shop/` folder of a host. It leaves out the `/api` routes, so in this copy the Objects page opens `.glb` files and the sample mug only, and the Buildings page has no `.ifc` download. To try it on this computer, serve a folder that holds `out/` renamed to `model-shop/` (with the skill's `scripts/serve_site.mjs`, or any static server), and open `http://127.0.0.1:8080/model-shop/`.

**Drawings are read inside the browser tab there.** The same reader (`tools/read_drawing.py --lines`, no AI) runs in [Pyodide](https://pyodide.org), which is Python built for browsers. The file is not uploaded: once the page says the reader is in the tab, it reads with the internet turned off. The reader is about 30 MB, fetched once for a browser and kept by it, and 5 MB more for a DXF. On this repository's benchmark drawings that have text, the sample sets and 84 fresh ones, 141 of 142 buildings came out the same as on the command line, and one wall of the other was 1 mm off. A PDF whose words are shapes, and a scan, still need the app on your own computer. What was read lasts until the page is closed. It has been tried in Chromium only.

`pnpm run build:static` fetches Python and its packages from their makers, checks each against the SHA-256 in `tools/in_browser/files.json`, and puts them in `out/reader/`, so the site serves all of it itself. The versions are the ones Pyodide 314.0.8 comes with, and Pillow, Shapely and cryptography are a little older than the app's own. A trapped PDF would find itself in a browser tab, with no way to the network from the reader.

The public copy changes only when someone runs the **publish site** workflow (`.github/workflows/pages.yml`, or `gh workflow run pages.yml`). Merging a pull request does not publish anything.

## Test it

```bash
pnpm exec vitest run lib
```

This runs the tests for `lib/building.ts`: they measure the built pieces (wall lengths, door holes, window sills and frames, corners, slabs, basements, parapets, ground levels, fittings, floor areas) against the numbers they came from, and check the plain-word error messages, inside-wall thicknesses and grid lines. They need no network and no keys. `lib/rooms.test.ts` compares every room of the demo clinic with an area worked out by hand.

```bash
uv run --quiet tools/test_ids.py
```

This writes the demo clinic's `.ifc` file with a Uniclass code on every part and checks it against [a small IDS file](public/samples/codes.ids) that asks for each. All must be met. Then one code at a time is taken out, and that requirement alone must fail and name each part. It also hands the checker files that are not IDS or are made to do harm. The file with codes passes the same validator as below.

```bash
uv run --quiet tools/check_ifc.py
```

This checks the `.ifc` writer, in both kinds of file, on the four samples, the demo clinic and harder buildings (thin inside walls with grid lines; curved walls under a parapet; a straight and a curved wall full of doors and windows that touch; three storeys over a basement; a room inside a room). Each file must pass IfcOpenShell's validator with the rules of its own version, and read back as 3D at the right size and height, with every wall on its floor at its own thickness, every door and window inside its own hole, each grid line at its place with its name, and each room named, on its floor and as big as it says. It needs `pnpm install` first, because the rooms are worked out in `lib/rooms.ts`. The IFC4 file must also use only what the Reference View names, with each wall's solid as big as the wall less its doors and windows. In Revit 2026.5 the demo clinic's 18 rooms arrive with their numbers, names and areas when the file is opened. The areas are measured again by Revit there: one is 0.47 m² off, the others less.

```bash
node tools/read_ifc.mjs
```

This reads the `.ifc` files with web-ifc, a second program that shares nothing with the one that writes them. It must read both kinds without a complaint and find the same walls, doors, windows, rooms and amounts in each.

```bash
git clone --recurse-submodules https://github.com/buildingSMART/ifc-gherkin-rules
uv run --quiet tools/check_rules.py ifc-gherkin-rules
```

This runs [buildingSMART's own rules](https://github.com/buildingSMART/ifc-gherkin-rules) on the same buildings, 28 files, and takes several minutes. On 27 December 2026 they found no error in any of them. The IFC4 files get one warning: they do not say where on Earth the building stands, which a drawing does not tell. Two of the rules stopped with a fault of their own, one on every IFC2X3 file and one on the three IFC4 files with curved walls. The second, that an arc must not be a straight line, is checked in `tools/check_ifc.py` instead. This is their rules on your own computer, not their validation service and not a certificate.

```bash
uv run --quiet tools/check_gbxml.py
uv run --quiet tools/check_espr.py /path/to/esp-r
```

The first opens the `.gbxml` files of seven buildings in OpenStudio, compares rooms, areas and volumes with the app's own, and runs a year in EnergyPlus. The second does the same with [ESP-r](https://github.com/ESP-rCommunity/ESP-rSource), a program from the University of Strathclyde that you build yourself. It reads the file line by line and stops at what others let pass, so it found faults that OpenStudio did not. Neither knows the walls' materials, so the energy figures mean nothing: what is tested is that the building arrives whole.

```bash
uv run --quiet tools/check_outlines.py
uv run --quiet tools/check_licences.py
```

This opens the `.dxf` and `.geojson` files of the samples and the demo clinic with programs that are not ours (ezdxf and Shapely) and checks that they need no repair and give back every room's name, number, outline and area, by both ways of measuring. Give it building files to check those instead.

```bash
uv run --quiet tools/pdf_walls.py
uv run --quiet tools/test_text_check.py
uv run --quiet tools/test_drawings.py
uv run --quiet tools/test_grids.py
uv run --quiet tools/test_curves.py
uv run --quiet tools/test_seen.py
uv run --quiet tools/test_scans.py
uv run --quiet tools/test_levels.py
uv run --quiet tools/test_office.py
uv run --quiet tools/test_dxf.py
uv run --quiet tools/test_models.py
uv run --quiet tools/test_hostile.py
```

These check the drawing reader's free steps: pairing lines into walls, stopping a PDF whose numbers are not text, and, on the demo clinic's own drawings, finding the grid lines, scale and levels and measuring every inside wall to within 5 mm of its place and of its thickness. Then the whole clinic is read from its lines alone and every wall, door, window, room name and room number must come back, with none extra. `test_scans.py` turns drawings into scans (askew, folded, grainy, unevenly lit), reads them, and checks that every part comes back marked to be looked at. `test_grids.py` does the same as the clinic's test with odd grid names, with the plan at three angles on its sheet, and with no grid. `test_office.py` reads a floor drawn with a working office's habits: a door schedule in pictures, toilet cubicles, a glass screen, grey outside walls, and a door in no wall. The last one runs the whole reader with a stand-in for the AI model, so everything around the model is tested. No key, no cost.

```bash
pnpm exec vitest run
```

This runs every test file: the `lib` tests above, and `app/buildings/page.test.tsx`, which works the Buildings page through the assistant's page object (samples, new numbers, a refused building, the roof and floors, undo) and checks the page after each step. `pnpm test` starts the same runner in watch mode (it reruns the tests whenever a file changes).

```bash
pnpm run build && node tools/check_pages.mjs
```

This uses every page in a real browser (Chromium, the engine of Chrome and Edge, installed once with `pnpm exec playwright install chromium`), at desktop, laptop and phone width, light and dark. It opens the examples and the sample drawing, changes numbers, corrects and accepts a reading, takes every download, uploads the demo drawing set and corrects it, makes an object from a photo and from a description, and fails on any error in the page, text that is too small or faint, a button that is too small or covered, and anything in the way of a screen reader or the keys that a program can find ([axe](https://github.com/dequelabs/axe-core), the rules of WCAG 2.2 A and AA). It also opens the pages in a browser that cannot draw in 3D, as on many remote desktops: they say so, and the plan, the rooms and the other files still work. Small servers on your own machine stand in for the AI model and the GPU, and your keys are not used, so it is free. `node tools/check_pages.mjs static` does the same on the copy for static hosting, after `pnpm run build:static`, and `BROWSER=firefox` or `BROWSER=webkit` (Safari's engine) before either does it in that browser. Every pull request is checked in all three. The static copy also reads four drawings in the tab with the network off, and compares each with the command line's reading.

```bash
pnpm run build && uv run --quiet tools/test_api.py
```

This reads three demo sets as the page does, through the API and through MCP (with the protocol's own Python client, in its newest version and an older one), and compares the building, the `.ifc` file and the list of doubts. Then it checks that a wrong key, another key's drawing and anything over a key's limits are refused. It makes its own keys and deletes them and its drawings afterwards.

```bash
node --test tools/test_agent.mjs
```

This runs the assistant's network with the real browser runtime and a scripted model in place of an AI provider, so it sends nothing anywhere: the front agent gets the ten page actions that change or read the building within the skill's size limit per call, a scripted turn reaches the page exactly as asked, a question about a drawing goes to the drawings specialist and changes nothing, neither agent has anything to start a paid reading with, arguments outside an action's rules never reach the page, and every action refuses with a reason away from the Buildings page.

```bash
pnpm run build:static && node tools/check_agentic.mjs
```

This runs the Open Agentic Web Challenge's own check of a site (its `conformance/check_site.mjs`, fetched at one fixed commit) on the static copy. It reads the published files as another site would, then opens the page in Chrome, saves a made-up key, sends the assistant two messages and answers for the model, so nothing leaves your computer. Every pull request is checked with it.

```bash
pnpm run lint
pnpm exec tsc --noEmit
```

Lint (a scan for common code mistakes) and type checks (TypeScript checking that every value is used as its declared type). Both pass with no errors. Lint skips the copied runtime in `public/runtime/`.

**On Modal**, `modal run <file>::check_imports` is a cheap check, on a CPU, that an app's image builds and its libraries load.

Every pull request runs all of these on GitHub by itself, plus both builds (`.github/workflows/checks.yml`), with no keys and at no cost. The exceptions, to run by hand, are the Modal checks, buildingSMART's rules (minutes long) and ESP-r (which has to be built first).

## Project structure

```text
app/
  layout.tsx                    Page frame: fonts, tab titles, the shared header, the assistant
  assistant.tsx                 The Ask Model Shop panel, where the browser runtime mounts the chat: part of the page's own HTML, so it is there first
  assistant-there.ts            Lets the 3D view draw its first picture once the assistant is there, or after two seconds
  workshop.tsx                  Header and page links; holds the objects made and the GPU job across pages
  tab.ts                        What the Buildings page has open, for as long as the tab is
  page.tsx, buildings/page.tsx  Buildings page, where the app opens: samples, the numbers editor, the floor summary, the assistant's page object
  buildings/page.test.tsx       Tests the page object the assistant works through
  buildings/layout.tsx          The Buildings tab title
  objects/page.tsx              Objects page, with the waiting panel and run log
  how-it-works/page.tsx         How it works page
  how-it-works/measured.ts      Its scores and times, which a test compares with this file
  api/generate-image/route.ts   Description to picture (Z-Image Turbo or FLUX.1 [dev])
  api/generate-model/route.ts   Picture to GLB (Modal, or the Hugging Face Space fallback)
  api/read-drawing/route.ts     Upload a PDF, start the reader, report progress, serve its pictures, save corrections, list and delete drawings
  api/building-ifc/route.ts     Building numbers to an .ifc file, with tools/to_ifc.py
  api/auth/[[...path]]/route.ts Signing in and out, and people's roles
  api/look/route.ts             Hands a picture of a room to the painter, for the imagined look
  api/v1/[[...path]]/route.ts   The app for other programs, with an access key (docs/API.md)
  components/InputHandler.tsx   Photo or description input, picture model, 3D model, Draft or High
  components/ModelViewer.tsx    3D view for objects (React Three Fiber)
  components/BuildingViewer.tsx 3D view for buildings: true scale, labels, sun, GLB and IFC downloads
  components/Walk.tsx           Standing inside: keys, mouse, touch and game controller; Headset.tsx does it in VR
  components/Look.tsx           The imagined look: having rooms painted, and plain or imagined; plates.ts takes the pictures, coat.ts puts them on the walls
  components/Film.tsx           Writing a walk into a video file, in the browser
  components/Surfaces.tsx       Floors, walls and ceilings as seen from inside, drawn here, and choosing them; Solids.tsx draws the building's own pieces
  components/SheetView.tsx      The drawing a floor was read from, with the reading over it, to correct
  components/CheckList.tsx      What to check first, and the checked reading as a file
  components/FloorRooms.tsx     A floor's room list, what to check, and the outline downloads
  components/SampleDrawing.tsx  The Sample drawing button: a saved reading of the demo clinic's drawings
  components/FloorPlan.tsx      One floor from above, to scale, with its rooms to pick
  components/DrawingUpload.tsx  The Open a drawing panel: upload, choose floors, progress, check pictures
  components/ReadHere.tsx       The same panel in the public copy, where the tab itself reads the drawing
  icon.svg, apple-icon.png      Browser tab and home screen icons
  globals.css                   All styles
lib/
  building.ts                   A building as numbers, turned into exact 3D pieces; plain-word checks
  building.test.ts              Tests for building.ts
  rooms.ts                      The rooms: what is left of a floor once its walls are cut away, with names and areas
  edit.ts                       Correcting a reading: keep, move, delete and draw walls, doors and windows
  outlines.ts                   Room outlines as DXF and GeoJSON, and the list of rooms to check
  rooms.test.ts                 Tests for rooms.ts and outlines.ts, against areas worked out by hand
  plan.ts                       A floor from above as flat shapes: walls cut at their openings
  codes.ts                      Classification codes: the systems, the usual codes, the person's own
  cobie.ts                      The COBie tables
  api.ts                        What another program may do: send, follow, read, fetch, delete
  mcp.ts                        The same for agents, over the Model Context Protocol
  keys.ts                       Access keys, their limits and what each has used
  intake.ts                     Takes a drawing file in, for the page and the API
  kind.ts                       What a drawing file is by how it starts: PDF, DXF, or why not
  ifc-file.ts                   Runs tools/to_ifc.py for the routes
  agent.ts                      What the assistant reads about a building; the Numbers box's check
  drawings.ts                   The drawings kept on disk: their state, stopping a reader, deleting, the time limit
  drawings.test.ts              Tests for deleting and the time limit, in a temporary folder
  site.ts                       Full app or static copy: the base path, and the note where a server is needed
instrumentation.ts              Runs when the server starts: deletes drawings past the time limit, if one is set
types/3d-model.ts               Request types, and the lists of 3D models and picture models
tools/read_drawing.py           The drawing reader (Python, run with uv)
tools/in_browser/               The drawing reader for the public copy: what it is built from, and the worker it runs in
tools/read_lines.py             Reads a floor from the drawing's own lines, with no AI
tools/shut_in.py                The walls round the process that opens a PDF: no key, no network, limits
tools/test_hostile.py           Damaged, oversized and trapped PDFs, and a program that tries to get out
tools/test_grids.py             Odd grid names, a grid at an angle, and none
tools/test_curves.py            Curved walls, with the doors and windows in them, as PDF and DXF, and under an AI's reading
tools/scale.py                  The scale of a plan, measured two ways, in metric or feet and inches
tools/dxf_sheets.py             A DXF laid out as PDF pages, with its wall layers marked; tools/test_dxf.py checks it against the same buildings as PDFs
tools/schedules.py              Door and window tags on a plan, and the schedules with their sizes
tools/scans.py                  Lines traced from a scanned drawing; tools/pretend_scan.py makes a scan of a drawing to test it on
tools/pdf_walls.py              Walls measured from the drawing's own lines, with a self-check
benchmark/                      Made-up drawings in nine styles with exact answers, and our reader's results
lib/quantities.ts               The building counted and measured, as tables; lib/xlsx.ts writes them as a spreadsheet
lib/hip.ts                      The slopes, ridges and valleys of a hipped roof and of gabled wings
lib/compare.ts                  What changed between two issues of a drawing set
lib/as-built.ts                 A scan of the real floor laid on its drawing, and what differs; lib/pretend-cloud.ts makes a scan of a model to try it on
lib/walk.ts                     Walking through a building: what stops a person, stairs, and the open floor above them
lib/controller.ts               What a game controller says: sticks with their slack taken off, and which buttons do what
lib/find.ts                     What a person is looking at or pointing at, what one can ask the way to, and the way there on foot
lib/surfaces.ts                 What floors, walls and ceilings are made of: chosen, or assumed from the room's name, with their areas
lib/film.ts                     The walk of a film, picture by picture: where it goes, how fast it turns and where it stops
lib/mp4.ts                      The video file (.mp4) around the pictures that the browser's encoder has pressed
lib/imagine.ts                  The imagined look: where to take pictures of a room from, and what the image model is asked for
lib/look.ts                     Whether the building is still the same in a painted picture, and pulling it straight
lib/unfold.ts                   A room unfolded on one sheet, face by face; lib/blend.ts and lib/level.ts put several pictures together on it
lib/shapes.ts                   What each kind of furniture looks like: cushions, legs, drawers, a tap; and the leaf of a door with its handles
lib/drawn.ts                    A building out of rooms that somebody named: its walls, doors, windows, stairs, roof and furniture
lib/layout.ts                   Where those rooms go when nobody said: on both sides of a hall, floor on floor
lib/link.ts                     A building in an address, and out of it again
lib/bridge.ts                   What other websites' assistants can have drawn; tools/build_bridge.mjs puts it in one file for the static copy
lib/furnish.ts                  Furniture and fittings: where a thing can stand, a good place for it, and moving, turning and taking out
app/components/Furnish.tsx      Furnishing from inside and on the plan; Models.tsx opens the .glb files that people bring in, objects.ts takes them from the Objects page
app/components/lighter.ts       A model with very many triangles, made light enough for a room (meshoptimizer); shelf.ts keeps the files in the browser
lib/sha256.ts                   The fingerprint of a file, also where the browser gives none (plain http)
lib/capture.ts                  A capture of the real place: which way is up, its size, where it lies, and what in it stops a person
lib/glb.ts                      The real size typed on the Objects page, written into the .glb file
lib/gbxml.ts                    The building as an energy program wants it (.gbxml); tools/check_gbxml.py opens it in OpenStudio and runs EnergyPlus, tools/check_espr.py does it with ESP-r
lib/guard.ts                    Every API route goes through it: other web pages are refused, and so is anyone without a session or the role it takes
lib/spending.ts                 What each person may spend on AI and the GPU in 30 days, and what they have
lib/sign-in.ts                  Signing in with an organization's own accounts (OpenID Connect, SAML); lib/people.ts keeps people, roles and sessions
lib/accept.ts                   A named person accepting a reading, withdrawn by any later change, and the one-page report
Dockerfile                      The buildings side as one container; tools/check_container.mjs tries it with no network
tools/benchmark.py              Draws the benchmark, scores any reader on it and shows where it went wrong
tools/score_ifc.py              Scores a reading against the building's own digital model (.ifc)
tools/draw_building.py          A building to a CAD-style drawing set, PDF or DXF, with exact answers
tools/test_drawings.py          Checks the reader's free steps and the no-AI reading on the demo clinic's drawings
tools/test_models.py            Runs the whole reader with a stand-in for the AI model
tools/check_pages.mjs           Uses every page in a real browser, with stand-ins for the AI model and the GPU
tools/read_film.py              Reads a film of the walk with FFmpeg and says what is in it, for check_pages.mjs
tools/test_text_check.py        Checks the stop for PDFs whose numbers are not text
revit/                          The Revit add-in: ModelShop.cs builds a reading as native elements; Check.cs is only in the build that tests itself inside Revit
tools/to_ifc.py                 A building to IFC2X3 for Revit, or to IFC4's Reference View (IfcOpenShell, run with uv); lib/ifc.ts gives it the stairs, furniture and colours, lib/ifc-shape.ts the shapes of one's own models
tools/keys.mjs                 Makes, lists and removes access keys for other programs
tools/test_api.py              Checks that the API and MCP give what the page gives, and what a key may not do
tools/check_ids.py              Checks an .ifc file against a buyer's IDS file (IfcTester)
tools/test_ids.py               Checks the codes in the .ifc file and that check
tools/read_ifc.mjs              Reads its files with a second, unrelated program (web-ifc)
tools/check_ifc.py              Checks to_ifc.py on twelve buildings, as IFC2X3 and as IFC4: validator rules, sizes, walls, holes, rooms, grids
tools/check_licences.py         Fails on a licence that is not allowed, and on anything missing from LICENCES.md
tools/check_rules.py            Runs buildingSMART's own rules on its files, by hand
tools/measure_objects.py        How near a model made from photos comes to the real thing
tools/record_pages.mjs          Records the three moving pictures at the top of this file: the Buildings page, and the Objects page from real runs
tools/check_outlines.py         Opens the room outline files with other programs and compares
tools/test_agent.mjs            Runs the assistant's network with a scripted model
tools/check_agentic.mjs         Runs the Open Agentic Web Challenge's own check of a site on the static copy
trellis_modal.py                TRELLIS.2 on Modal, with Draft and High
trellis1_modal.py               TRELLIS v1 on Modal (and the unused text model)
hunyuan3d_modal.py              Hunyuan3D-2.1 on Modal
zimage_modal.py                 Z-Image Turbo on Modal
klein_modal.py                  FLUX.2 [klein] 4B on Modal, for the imagined look
tools/paint_here.py             The same model on your own computer, with no graphics card
public/samples/                 The sample mug (its photo and a ready-made TRELLIS.2 model) and the demo clinic's numbers
public/samples/clinic-drawing/  The demo clinic's drawing set, its reading and check pictures (tools/test_drawings.py --save)
public/samples/clinic-drawing-2/  A second issue of it: two walls moved, a door gone
public/samples/clinic-look/     Its rooms painted beforehand for the imagined look, by this app and tools/paint_here.py, with a list of where each picture was taken
public/model_shop.hocon         The assistant's agent network (source); model_shop.network.json is built from it
public/openapi.json             The API described for tools that generate a client
public/agent-manifest.json      The assistant's manifest: network, default AI router, actions
public/site-actions.js          The eleven actions the assistant can take on the Buildings page
public/bridge/                  For other websites' assistants: bridge-actions.js is the one action they can use, the rest is built by the skill
public/site.js                  Boots the browser runtime in the Ask Model Shop panel
public/draco/                   Opens .glb files packed with Draco (from three.js, Apache 2.0)
public/runtime/                 The browser runtime, copied unchanged from the agentify-website skill (Apache 2.0)
docs/                           Images for this README
```

Created while the app runs, and ignored by git: `.drawings/` (each uploaded drawing set, its progress, its building and its check pictures) and `demo/` (output of the command line runs).

### A building as numbers

This is the first sample, a 6 by 4 metre studio. Points are in metres on the plan (x to the right, y up the sheet).

```json
{
  "name": "Studio, 6 by 4 m",
  "wallThickness": 0.2,
  "levels": [{
    "name": "Ground", "height": 2.7,
    "outline": [[0, 0], [6, 0], [6, 4], [0, 4]],
    "openings": [
      { "wall": 0, "at": 1, "width": 0.9, "height": 2.1, "kind": "door" },
      { "wall": 0, "at": 3.4, "width": 1.8, "height": 1.2, "sill": 0.9, "kind": "window" },
      { "wall": 2, "at": 2.1, "width": 1.8, "height": 1.2, "sill": 0.9, "kind": "window" }
    ]
  }]
}
```

- `outline`: the centrelines (the middle line through the wall's thickness) of the outside walls, corner by corner, as a closed loop.
- `sides`: a thickness for each outside wall, in the outline's order. Leave it out when they are all `wallThickness`.
- `walls`: inside walls, each as a start point and an end point, with an optional third number for its own thickness.
- `assumed` on a door or window (`height`, or `sill` alone) and on a level (`true`): nothing in the drawing gives that height, and the usual one stands in.
- `openings`: a door can also have `door` (`single`, `double`, `sliding` or `folding`), `hinge` (`start` or `end`: the jamb nearer that end of the wall) and `opens` (`left` or `right` of the wall, looking from its start), each left out when it is not known; `tag` is its mark on the drawing. `wall` is the wall's number (outline sides first, counting from 0, then inside walls), `at` is the distance along that wall to the opening's near edge, then `width`, `height`, and `sill` (the height of a window's bottom edge above the floor).
- `levels` stack from the bottom. A building can also have `fixtures` (furniture and fittings), `base` (a first floor below ground, for basements), `parapet` (a low wall round the roof edge), `balustrade` (glass on top of the parapet), `site` (ground levels around the building) and `colors`. The `Building` type in `lib/building.ts` describes every field.

## Costs and speed

All figures were measured on this project, with one or a few runs each; the single runs are marked. Treat them as rough guides, not benchmarks. All GPUs are NVIDIA L40S on Modal. A cold GPU is one that has to start up first; a warm one is still running from a job less than a minute before.

| What | Time or cost |
|---|---|
| TRELLIS.2 Draft, cold GPU, through the app | 4 to 6 minutes |
| TRELLIS.2 Draft, warm GPU | Much faster than cold |
| TRELLIS.2 High | About 3 times Draft |
| TRELLIS v1, cold GPU | 2:11 (one run) |
| Hunyuan3D-2.1, cold GPU | 3:38 and 3:48 (two runs) |
| Z-Image Turbo picture, cold GPU | 41 seconds to about 3.5 minutes |
| Z-Image Turbo picture, warm GPU | 4 to 5 seconds |
| FLUX.1 [dev] picture | About 10 to 30 seconds |
| A room painted for the imagined look, on four processor cores | about 8 minutes, free |
| Claude reading a drawing | About $0.50 a floor |
| A whole 12-floor drawing set | 11 minutes, $5.91 (one run) |

The three 3D models on the same three photos, in seconds of GPU work once the model is loaded (seed 42, one run each, 16 Nov 2026):

| Model | Cut-out | Chair | Mug |
|---|---|---|---|
| TRELLIS.2 | 133 s | 48 s | 91 s |
| TRELLIS v1 | 52 s | 26 s | 24 s |
| Hunyuan3D-2.1 | 104 s | 90 s | 80 s |

**One photo against four.** TRELLIS v1 made five objects twice on 27 December 2026, from one picture and from four, each a quarter turn from the last. Four of them have a true 3D model to lay the result on (`tools/measure_objects.py`). The distance is the mean between the two surfaces, as a share of the object's longest side.

| Object | Off, one picture | Off, four pictures | The back |
|---|---|---|---|
| Chair | 1.26% | 1.14% | One picture made up a metal plate; four give the leather back it has |
| Stool | 0.90% | 0.70% | One picture closed the opening under the backrest; four leave it open |
| Cabinet | 1.99% | 1.49% | One picture lost the top board; four have it. In both the white sides came out black |
| Sofa | 1.17% | 1.18% | The shape is as good; the colour is more even from four |
| Binoculars | no true model | no true model | One picture gave a silver body; four give the dark one it has |

So four pictures help little with the shape as a whole and a lot with the sides the first one does not show. Each took 16 to 41 seconds of work on the GPU, about the same for one picture as for four. It is five objects, one run each, and shop pictures on white: the white cabinet was probably cut out of its white background along with it, so give a white object a darker one. The pictures and true models are from [Amazon Berkeley Objects](https://amazon-berkeley-objects.s3.amazonaws.com/index.html) (Amazon.com and its makers, CC BY 4.0) and are not in this repository.

**How good the drawing readings are.** The test drawing set was a 12-floor office building drawing set (third-party, not in the repository). On two of its floors, the app's readings scored 0.95 against readings checked by hand. The score runs from 0 (nothing matches) to 1 (every wall, door, window and piece of furniture matches).

**Why Claude reads the drawings.** In a separate test on the same two floors, with the same instructions and pictures, Claude Opus 5.5 scored 0.97, against 0.33 for Qwen3-VL-32B and 0.16 for Qwen3-VL-8B, two open vision models run on Modal. One run each, with the open models untuned.

**Spending guards in the code.**

- Each model keeps at most one GPU running, shuts it down after 60 seconds idle, and caps each job (10 minutes for TRELLIS.2 and TRELLIS v1, 15 for Hunyuan3D-2.1, 5 for Z-Image Turbo).
- The download step caches the weights in Modal volumes, so GPU time is not spent downloading them. The TRELLIS.2 and Hunyuan3D-2.1 GPU machines run with downloads turned off, so a missing file fails at once instead of downloading on GPU time.
- The drawing reader asks before reading any floor and stops at 15 dollars per drawing set. Each Claude call books its worst-case cost against that cap before it starts, so floors read in parallel cannot overshoot it.

## Security

- **Local only, on purpose.** Both `pnpm run dev` and `pnpm run start` listen on 127.0.0.1, so only this computer can open the app. (By default, Next.js accepts connections from other devices on the network; the `-H 127.0.0.1` in `package.json` turns that off.) A web page open in the same browser could still send requests to that address, so every `/api` route refuses another page's requests and any name but this computer's own (add yours to `MODEL_SHOP_HOSTS` in `.env.local` if you put it behind a proxy). Until [sign-in is set up](#letting-a-team-in), anyone who can open the pages can see every drawing and spend your GPU and API credit, so do not put it on a network before that. With sign-in, an administrator can limit what each person spends in 30 days. (The [API for other programs](docs/API.md) asks for a key and keeps to its limits.)
- **Signing in, for teams.** With sign-in set up, every route but the sign-in itself refuses a request without a session, and whatever the person's role does not allow. The API for other programs asks for its own key instead. `lib/sign-in.test.ts` tries every route both ways, and fails when a new route is not in it.
- **No GPU starts for a stranger.** The Modal endpoints are public web addresses, so each one first checks the shared key on a small CPU machine. The check uses a constant-time comparison (one that takes the same time however close a guess is, so the key cannot be worked out by timing). A wrong or missing key gets an error, and no GPU starts. Empty or oversized requests are refused the same way, also before any GPU starts.
- **No keys in the repository.** Keys live in `.env.local` and in the Modal secret, and git ignores every `.env*` file. Only the server reads the keys; none is sent to the browser.
- **What leaves your computer.** Photos and approved pictures go to your Modal apps (or to the Hugging Face Space, in the fallback). Descriptions go to your Modal Z-Image app or to NVIDIA. For a drawing, pictures of the pages whose titles do not say what they are, and then of each floor you choose, go to the Claude API with the drawing's tags and legend text, unless you tick **This drawing must not leave this computer**. For the imagined look, pictures of a room and a list of what stands in it go to the painter at `LOOK_URL`, which can be this computer. [DATA.md](DATA.md) says what each feature sends, to whom and for how long.
- **A drawing is opened shut in.** The process that opens the file has no key, no network and nothing of yours to read, and is stopped when it takes too much memory or time. Damaged, locked and oversized files end with a plain message. [SECURITY.md](SECURITY.md) says how, how it is tested, and how to report a problem.
- **Uploaded drawing files stay on your computer.** The drawing, its progress, its building and its check pictures are saved under `.drawings/`, which git ignores. The server accepts only files that start like a PDF or a DXF, reads one drawing at a time, and serves back only check pictures whose names match the expected pattern.
- **Uploaded drawings can be deleted for good.** The Open a drawing panel lists what is kept, where, and what was sent to whom. **Delete** stops the reader if it is still at work and removes the drawing's whole folder. `DRAWINGS_KEEP_DAYS` in `.env.local` does the same by age, when the app starts and then every hour. Setting it for the first time also deletes the older drawings already there.

## Limitations

**Objects**

- One object per photo or description. The sides a photo does not show are guessed.
- A generated model has no size until you type one, and its proportions are the model's guess: measure two sides of the object if it has to be right.
- Results live only in the browser tab. Close it and they are gone, so download what you want to keep.
- Cold GPUs take minutes, and each model handles one job at a time.
- The usual time window is shown for TRELLIS.2 only. Draft and High exist for TRELLIS.2 only.
- A Z-Image Turbo picture request gives up after 5 minutes, and a FLUX.1 [dev] request after 3. A cold Z-Image Turbo start has taken about 3.5 minutes, which leaves little room.
- FLUX.1 [dev] is for non-commercial use.
- `generate_text` in `trellis1_modal.py`, the old direct text-to-3D model, is a leftover: the app no longer calls it.

**Buildings**

- A roof is flat, pitched with one ridge over the whole top floor, hipped (every wall has a slope), or gabled over each wing (the narrower wing's ridge runs into the wider one's slope). With wings all slopes are equally steep, with a valley where two meet. The last two need a top floor with straight walls and square corners, and two wings in one line must be equally wide to have gables. In the energy file the space under a pitched roof is an unheated room of its own. Curved walls are parts of circles, and only the drawing's lines give them. The AI is asked for straight walls, and where the lines show a curve, it takes the place of those, with its doors and windows (tried with a stand-in for the AI, not yet with a real model). A round end that stands out past the outermost grid line is read whole, and flagged to be looked at. The slope of a roof and the way it runs are read from the elevations or a section, where they mark EAVES and RIDGE with their heights and draw the slopes; where they do not, the roof is drawn flat and the reading says so. Both were checked on made-up drawings only. A door whose swing is not known is an opening without a leaf, and sliding and folding doors have no leaf either. Furniture and fittings are simple boxes.
- Revit 2026 does not cut the holes of windows in a curved wall when it opens the `.ifc`: the windows stand in a closed wall. Other programs cut them, and so does the add-in.
- The imagined look is a painting, not a promise: only the walls, doors, windows and the places of the furniture are from the drawing. Models that you brought in yourself keep their own surfaces, and rooms seen through an open door stay plain until they are painted too. Up to 200 painted rooms are kept in the browser, on that computer only; change a room and its picture no longer counts.
- A film is written picture by picture as the view draws them, so its page has to stay in view: in a window that nobody sees it waits, and goes on when you come back. It has no sound. In a film of your own walk a slow computer leaves out pictures, because you do not wait for it. Writing films needs a browser of the last few years, on an address that begins with `https` or on this computer itself. Of a computer that asks for less motion you get still views, one after another.
- The ground around a building is cut out by its bounding box (the smallest rectangle that holds the whole plan), so an L-shaped plan leaves bare ground in its inner corner.

**Drawings**

- DXF files, PDFs exported from CAD, and scans. In a PDF whose text was turned into shapes the words are recognised first (up to 40 pages), and a floor is left out when no row of its dimensions adds up. A scan can be read without AI (step 2 of the drawing reader), but it is not ready for every one. Of five old survey sheets drawn by hand that it had never seen, it found a floor on one; mended, it scores between 0.47 and 0.81 on them, and 0.26 and 0.81 on the two floors of a newer survey that is only a picture. On made-up scans it does far better: 0.97 on 36 benchmark drawings of floors it had never been given, against 1.00 for the same drawings as CAD files. The weakest are office drawings with cubicles and glass screens, at 0.81, and a fold in the paper over a wall can still cost a door or a window. The sheet has to be flat, at 200 dots per inch or more: no phone photo. It may be sideways or upside down. With AI, no real scan has been tried.
- The scale comes from the dimensions written on the plan, in millimetres, centimetres, metres, or feet and inches: from the numbers between grid lines and, separately, from the numbers on the dimension lines. When the two disagree the page says so and the floor is left unticked. A plan with neither takes the scale that is written on its sheet, with a warning to check it, and without one of those it is left unticked.
- A floor whose level neither its plan nor a section or elevation gives is placed between its neighbours: a guess, and the page says so. So is a door or window height that no schedule and no elevation gives: the usual one stands in, marked as assumed in the app, the spreadsheet and the `.ifc`. Heights inside the building are never taken from an elevation, which does not show them.
- Readings must be checked against the check pictures. Doors are the weakest part.
- Inside-wall thickness is read wall by wall. On the scored set (three walls checked by eye per floor) it was right on one floor and 5 cm too thin on the other. An outside wall gets a thickness of its own only when it is drawn along at least two fifths of its length.
- A building read from drawings is plainer than a hand-typed one: no site, colours or facade (outside face) details. A floor that fails keeps its place, with its neighbour's outline and no inside walls.
- Claude's accuracy has been scored on two floors of one drawing set only. The hand-checked readings were first drafted with Claude's help, which may favour Claude in the comparison with the open models. The way without AI has been scored on [eight more buildings](#reading-a-floor-with-no-ai), two of them against the models their own designers made.

**Running it**

- One server for everyone: drawings are read one at a time, and there is no second machine to take over. Sign-in, roles and spending limits are there once you [set them up](#letting-a-team-in); until then the app is for one computer (see [Security](#security)).
- A capture is shown as it was made: it is not cleaned, and moving through a very large one can be slow.
- The pages are tested in Chromium, Firefox and Safari's engine, not on a real phone or tablet.

## Credits

**Models**: TRELLIS.2 and TRELLIS by Microsoft; DINOv3 and DINOv2 by Meta; BiRefNet; Hunyuan3D-2.1 by Tencent; Z-Image Turbo by Alibaba's Tongyi lab; FLUX.1 [dev] by Black Forest Labs, through NVIDIA's hosted API; Claude Opus 5.5 by Anthropic; rembg and Real-ESRGAN. Links are in [The models](#the-models). Qwen3-VL by Alibaba's Qwen team was tested against Claude but is not used.

**Libraries**: [Next.js](https://nextjs.org), [React](https://react.dev), [three.js](https://threejs.org), [React Three Fiber and drei](https://github.com/pmndrs/react-three-fiber), [Tailwind CSS](https://tailwindcss.com), [Gradio's JavaScript client](https://www.npmjs.com/package/@gradio/client) (for the Hugging Face fallback), [Modal](https://modal.com) and FastAPI for the GPU apps, and [pdfplumber](https://github.com/jsvine/pdfplumber), Pillow and Anthropic's Python SDK for the drawing reader. Tests use [Vitest](https://vitest.dev) and Testing Library.

**Assistant runtime**: the browser runtime and the network format from Cognizant AI Lab's [agentic-web](https://github.com/cognizant-ai-labs/agentic-web) repository (agentify-website skill, copied at commit f8a4713), under the Apache License 2.0, kept with its licence in `public/runtime/LICENSE.txt`. `public/site.js` and the assistant's styles start from the same skill's templates.

**Tried with**: the captures [Ichinoe Nanushi Yashiki scans with iPhone12 Pro](https://sketchfab.com/3d-models/ichinoe-nanushi-yashiki-scans-with-iphone12-pro-12170f0a4259493f88c9402fda888cab) by seirogan and [drone-building-scans](https://huggingface.co/datasets/Matt1up/drone-building-scans) by Matt1up, both CC BY 4.0, and the [SLABIM](https://huggingface.co/datasets/BobH62/SLABIM) dataset. None of them is in this repository.

**Animation**: [cursor-swarm.js](https://github.com/ZhengLinLei/cursor-swarm.js) by ZhengLinLei, MIT, copied to `lib/cursor-swarm.js` with its licence at the top of the file.

**Fonts**: Instrument Serif, IBM Plex Sans and IBM Plex Mono, through Google Fonts.

**Photos**

- The chair photo in the GIFs: ["Carved wooden chair (2), Williamson Art Gallery"](https://commons.wikimedia.org/wiki/File:Carved_wooden_chair_(2),_Williamson_Art_Gallery.jpg), by Reptonix, CC BY 3.0, Wikimedia Commons.
- The sample mug photo: ["Bucharest mug (Unsplash)"](https://commons.wikimedia.org/wiki/File:Bucharest_mug_(Unsplash).jpg), by Alexandru Stavrică, CC0, Wikimedia Commons.

**Test drawings**: a 12-floor office building drawing set (third-party, not in the repository).

## Licence

Model Shop's own code is under the [MIT licence](LICENSE). The AI models it calls, the assistant runtime in `public/runtime/` (Apache 2.0) and the photos above keep their own licences: [LICENCES.md](LICENCES.md) lists them all, with what each allows.
