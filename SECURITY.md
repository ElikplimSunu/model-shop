# Security

## Report a problem

Open a private report: the repository's **Security** tab, then **Report a vulnerability**. Only the maintainer sees it. If that button is missing, open an issue that says only that you have a security problem to report, and you will be asked for the rest in private. Please do not open a public issue for something that could be used against people who run the app, and do not attach drawings that are not yours to share: a file made for the purpose is better.

Say what you did, what happened, and what you expected. You will get an answer within a week. Only the newest version on `main` is looked after.

## What the app is built to withstand

**A drawing is a stranger's file.** A PDF or a DXF can be made to break the program that opens it, so the reader is two processes (`tools/read_drawing.py`, `tools/shut_in.py`):

- One holds the API key and talks to the model. It never opens the drawing.
- The other opens the drawing, shut in: no key, no network, no other programs, its own folder as the only place it can write, and nothing of yours that it can read. It has to ask the first for every reading. The first checks each request, sends only text and pictures, and counts the cost itself.

It is stopped at 6 GB of memory or 20 minutes of work (`READER_GB` and `READER_CPU`, in seconds, change that), and a set of more than 600 pages, 800,000 lines in a DXF or 200 MB is refused. On a Mac this uses the system's sandbox, on Linux seccomp and Landlock. Where a system offers neither, the memory and time limits still hold and the reading's log says `limits only`.

`tools/test_hostile.py` reads twenty damaged, oversized and trapped PDFs, `tools/test_dxf.py` eight such DXF files. The first then puts a program in the reader's place that tries to reach the network, the key and other files. It runs on Linux and macOS for every change.

**Another program has a key with limits.** A key sees only the drawings it sent, may send so many a day and ask so often a minute, and cannot spend money on AI unless it was given an amount. Only fingerprints of the keys are kept. `tools/test_api.py` tries each of these for every change.

**Where people sign in, a role decides what they may do.** Sign-in is off until it is set up ([README](README.md#letting-a-team-in)). Then every route but the sign-in itself needs a session, and checks the person's role in the app and in the project on every request. A sign-in has to end in the browser that began it, once, with an answer the provider signed. `lib/sign-in.test.ts` tries every route with no session and with the wrong role, and sign-ins that were forged, changed or replayed.

**Known holes in what the app is built on** are looked for on every change too (`pnpm audit` and `pip-audit`). A serious one stops the change from going in.

## What it is not built for

Without sign-in set up, the app trusts whoever can reach it, so it listens only to the computer it runs on. Access keys guard `/api/v1/` alone, not the pages ([docs/API.md](docs/API.md)). Do not put it on a network before people have to sign in, nor without https. Even then it is made for one organization whose people know each other: a signed-in editor can fill the disk or spend the AI budget. The README says more under [Security](README.md#security).
