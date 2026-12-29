# What Model Shop sends, and where

Written for the person who has to approve this app for a company's drawings. It describes the code in this repository on 26 December 2026. Model Shop has no server of its own: you run it, with your own accounts, and it sends nothing to its authors.

## Drawings

| | Read by AI (the default) | "This drawing must not leave this computer" |
|---|---|---|
| Sent | A picture, 1,200 pixels on its longest side, of each page whose own titles do not say what it is (every page when no floor plan is found from the titles). Then, for each floor you choose, a larger picture, its grid positions, the short tags on the plan and the text of up to three legend or schedule pages | Nothing |
| To | Claude (`claude-opus-5-5`), through Anthropic's API, with your key. `DRAWING_MODELS` can give some or all of it to a model server of your own instead | Nobody |
| Not sent | The drawing file and its name | Everything stays |
| Cost | At most a few cents to sort the pages, about $0.50 a floor | Free |
| Result | Walls, doors, windows, furniture | Walls, doors and windows, with more to correct ([scores](README.md#reading-a-floor-with-no-ai)) |
| Works on | DXF files, and PDFs exported from CAD | Those too, when each plan has a title such as First floor plan. Not scans |

**How long Anthropic keeps it.** Up to 30 days for an ordinary API account, and up to 2 years for content flagged as breaking its usage policy ([its retention policy](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data)). It says it does not train models on it without your express permission, and that keeping nothing at all is a separate arrangement to ask for ([its API page](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention)). Its own API offers processing in the US or worldwide, not in the EU or the UK only ([data residency](https://platform.claude.com/docs/en/manage-claude/data-residency)). Those are Anthropic's terms, read in December 2026: check them, and your contract, before you rely on them.

**What stays on the computer that runs the app.** The drawing file, the check pictures and the building, in a folder per drawing under `.drawings/`. The page lists them, with what was sent to whom. They stay until you delete them there, or for the number of days in `DRAWINGS_KEEP_DAYS` if you set it. Deleting removes the whole folder, not to the bin. It does not reach what was already sent to a model, files you downloaded, or backups of the computer (Time Machine, for example). The files are not encrypted by the app.

**Drawings sent in by another program** ([the API](docs/API.md)) are read without AI, unless that program names an amount to spend and its key allows it. The page lists them with the others, under the name of the key.

**Words that are shapes** are recognised by a small model that comes with the reader and runs on this computer. Its engine, onnxruntime, is kept at version 1.28.0, because later ones report their use to Microsoft unless told not to.

**How the no-AI way is kept honest.** The reader is started without a model and without a key. A test on every pull request reads a two-storey set with the network shut and fails if anything tries to connect. The first run on a new computer does download the Python packages the reader is made of; nothing about a drawing is in those requests.

## Everything else

| Feature | Sent | To |
|---|---|---|
| Photo to 3D object | The photo | Your own Modal account. Without `MODAL_TRELLIS_URL`, a public Hugging Face Space |
| Words to 3D object | Your words, then the picture you approve | Your own Modal account, or NVIDIA if you choose FLUX.1 |
| Imagined look: a room painted like a photograph | Pictures of the room, taken by the app of its own model, and a list of what stands in it and what it is made of, with your words | Whoever paints at `LOOK_URL`: a program on this computer, or your own Modal account. For a drawing that must not leave this computer, only the first |
| Ask Model Shop (the assistant) | Your messages, and the building on the page: all its numbers, and its room names, which can hold a person's name. If you ask about a drawing, also what the reader noted on it: its progress, warnings and doubts. None of this when the drawing is marked as not leaving | Otari and the chat model it uses, with your own key |
| A building typed as numbers, the 3D view, the `.glb` and `.ifc` files | Nothing | Nobody |

How long Modal, NVIDIA, Hugging Face and Otari keep what they receive has not been checked for this page.

## The public copy

The site at https://elikplimsunu.github.io/model-shop/ is plain files on GitHub Pages. It has no server, no key and no upload: it cannot read a drawing or make an object. Its buildings stay in your browser. The assistant there talks from your browser straight to the AI provider you connect, and keeps that key in your browser's storage for `elikplimsunu.github.io`. Every site on that address shares that storage, so press **Delete setup** in the assistant's AI model settings when you are done. GitHub sees each visitor's address, as any web host does.

## Not there yet

No sign-in for people and no record of who did what. The app listens only to the computer it runs on for that reason. See the [open issues](https://github.com/ElikplimSunu/model-shop/milestones) under Ready for an organization.
