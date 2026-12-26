# Using Model Shop from another program

Send a drawing set, follow its reading, and fetch the building, its `.ifc` file and the list of what a person should check. Agents can do the same through [MCP](#for-agents). A program gets exactly what the page gets: `tools/test_api.py` reads three demo sets each way and compares them, on every change.

## 1. Make a key

On the computer that runs the app:

```bash
node tools/keys.mjs add "Site office"
```

It prints the key once. Only a fingerprint of it is kept, in `.drawings/keys.json`. Each key has limits, set when it is made:

| | Meaning | Unless you say otherwise |
|---|---|---|
| `--drawings` | The most drawings it may send in 24 hours. Deleting one does not give it back | 50 |
| `--requests` | The most requests it may make in a minute | 120 |
| `--dollars` | The most that AI readings may cost in 30 days | 0: no AI |

`node tools/keys.mjs list` shows the keys and `node tools/keys.mjs remove "Site office"` ends one at once. In the container: `docker exec <name> node tools/keys.mjs add "Site office"`.

## 2. Read a drawing

```bash
KEY=ms_…
API=http://127.0.0.1:3000/api/v1

curl -H "Authorization: Bearer $KEY" -F file=@plans.pdf $API/drawings             # answers with its id
curl -H "Authorization: Bearer $KEY" $API/drawings/$ID                            # ask again until state is choose_floors
curl -H "Authorization: Bearer $KEY" -X POST $API/drawings/$ID/read               # all floors, or -d '{"floors": [0, 2]}'
curl -H "Authorization: Bearer $KEY" $API/drawings/$ID                            # ask again until state is read
curl -H "Authorization: Bearer $KEY" $API/drawings/$ID/building                   # the numbers, in metres
curl -H "Authorization: Bearer $KEY" $API/drawings/$ID/doubts                     # what to check
curl -H "Authorization: Bearer $KEY" -o plans.ifc $API/drawings/$ID/ifc           # for Revit; ?without=furniture,site leaves parts out, ?schema=IFC4 writes the Reference View
curl -H "Authorization: Bearer $KEY" -X DELETE $API/drawings/$ID                  # the drawing and all that was made from it
```

`GET $API/drawings` lists what the key has sent and what it has left. [openapi.json](../public/openapi.json), which the app serves at `/openapi.json`, describes every request and answer for tools that generate a client.

**States.** `waiting` (in line, with `place_in_line`), `reading`, `choose_floors`, `read`, `failed` (`error` says why). When `can_be_read_again` is true, `POST …/read` reads what is missing; what was read is kept.

**Look at the doubts.** A reading is a draft. `doubts` lists pages that were left out, floors with a doubt, every wall, door and window that has only one sign in the drawing, with where it is and why, and rooms that do not add up. An empty list means each part has a second sign. It is no proof that the reading is right.

**Corrections.** Someone can open the drawing on the Buildings page, under Kept on this computer, and correct it. From then on `building`, `doubts` and `ifc` give the corrected one.

## With AI

By default nothing leaves the computer that runs the app, as with "This drawing must not leave this computer" on the page. To let a model read the drawing, say the most it may cost, up to 15 dollars: `-F ai=3`. [DATA.md](../DATA.md) says what is then sent, and to whom.

The amount is set aside from the key's dollars before anything is spent, and what was not spent comes back when the reading ends. A reading that is stopped half way counts in full, because the cost of what was under way is not known. `cost_to_read_all_usd` gives an estimate at `choose_floors`, before the costly part.

## When something is refused

The answer is `{"error": "…"}` in plain words, with one of these:

| Status | Why |
|---|---|
| 400 | The request makes no sense: not a PDF or a DXF, or a floor that is not there |
| 401 | No key, or one that is not known |
| 403 | The key may not use AI, or has too little left. Also a request from another web page, or to a name the app does not answer to |
| 404 | Nothing there, or a drawing this key did not send |
| 409 | Not now: the drawing has not been read yet, or could not be |
| 413 | Over 200 MB |
| 429 | Over the key's limit. For requests a minute, `Retry-After` says how many seconds to wait |

## For agents

The same abilities are at `/api/v1/mcp`, over the Model Context Protocol's Streamable HTTP, with the same key and limits. In Claude Code:

```bash
claude mcp add --transport http model-shop http://127.0.0.1:3000/api/v1/mcp --header "Authorization: Bearer $KEY"
```

The tools are `send_drawing`, `drawing_progress`, `read_floors`, `get_building`, `get_doubts`, `get_ifc`, `list_drawings` and `delete_drawing`. `send_drawing` takes files up to 20 MB in the message. A larger one goes by HTTP as above, and the agent works on with its id. It speaks the 2026-07-28 version of the protocol and those from 2025. It has no sign-in page, so it suits clients that let you set a header, and not those that insist on OAuth.

## Before you open it to a network

The app listens only to its own computer. Unless [sign-in is set up](../README.md#letting-a-team-in), its pages and their own addresses let anyone in. So when you put a proxy in front without that, let through `/api/v1/` alone, over https, and set `MODEL_SHOP_HOSTS` to its name. With sign-in set up, the whole app can go behind an https proxy, and `/api/v1/` still asks for a key.
