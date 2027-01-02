// Registers the Buildings page's operations with the agent runtime. agent-manifest.json loads this module through
// "actions.module"; the names in "actions.agentTools" reach the model as website_<name>.
// Each action calls the object the Buildings page puts on window.ModelShop while it is open (app/buildings/page.tsx),
// so the assistant and the page share one set of rules. A refusal is {ok: false, reason} with nothing changed.

const NOT_OPEN = {
  ok: false,
  reason: "The Buildings page is not open, so there is no building to work on. Ask the visitor to open Buildings in the menu at the top of the page.",
};

/**
 * Open the Buildings page for the visitor, who asked about the building on another page. The header (app/workshop.tsx)
 * takes the call and turns the page; the chat stays as it is, and so does a model that is being made on Objects.
 *
 * :return: A promise of the page object, or of undefined when nobody took the call or the page did not come.
 */
const opened = async () => {
  if (typeof CustomEvent === "undefined" || globalThis.dispatchEvent?.(new CustomEvent("modelshop:open", { cancelable: true })) !== false) return undefined;
  for (let tries = 0; tries < 100 && !globalThis.ModelShop?.page; tries++) await new Promise((ok) => setTimeout(ok, 100));
  if (globalThis.ModelShop?.page) globalThis.dispatchEvent(new CustomEvent("modelshop:done", { detail: "opened Buildings" }));
  return globalThis.ModelShop?.page;
};

/**
 * Wrap a page operation so that it opens the Buildings page first when that is not open, and refuses when it cannot.
 *
 * :param run: Takes the page object and the validated arguments.
 * :return: The action's execute function.
 */
const onPage = (run) => (args) => {
  const page = globalThis.ModelShop?.page;
  return page ? run(page, args ?? {}) : opened().then((now) => (now ? run(now, args ?? {}) : NOT_OPEN));
};

/**
 * Wrap a page operation that changes something: when it did, say what, in the page's own words, for the line under the
 * assistant's answer (public/site.js). A small model may say that it did a thing it never did; this line cannot.
 *
 * :param run: Takes the page object and the validated arguments.
 * :param words: Takes the arguments and the result and gives what was done.
 * :return: The action's execute function.
 */
const doing = (run, words) => onPage((page, args) => {
  const told = (result) => {
    if (result?.ok !== false && !result?.private) globalThis.dispatchEvent?.(new CustomEvent("modelshop:done", { detail: words(args, result) }));
    return result;
  };
  const result = run(page, args); // or a promise of it: a model of the visitor's own has to be opened first
  return result?.then ? result.then(told) : told(result);
});
/** The same for an operation that only reads: the line says when an answer was given without looking at the page. */
const looking = (run) => onPage((page, args) => {
  globalThis.dispatchEvent?.(new CustomEvent("modelshop:looked"));
  return run(page, args);
});
const viewed = ({ roof, floors, imagined }) => [roof === false && "took the roof off", roof === true && "put the roof on", floors && `showed ${floors === 1 ? "the bottom floor" : `the bottom ${floors} floors`}`, imagined === true && "showed the imagined look", imagined === false && "showed the rooms plain"].filter(Boolean).join(" and ") || "looked at the view";
const renumbered = ({ changes }) => (changes.length > 3 ? `changed ${changes.length} numbers` : `changed ${changes.map((c) => `${c.at} to ${c.to}`).join(", ")}`);

/** The samples of lib/building.ts, by name, so that a model knows them without asking (app/buildings/page.test.tsx compares the two). */
const SAMPLES = [
  "Studio, 6 by 4 m", "Two-bedroom bungalow, 12 by 8 m", "Two-storey house, 9 by 7 m", "House with a round end and a pitched roof",
  "L-shaped bungalow with a hipped roof", "House with two gabled wings",
];

/** The surfaces of lib/surfaces.ts, for the same reason and compared in the same test. */
const SURFACES = {
  floor: ["oak", "walnut", "carpet", "carpetblue", "vinyl", "tiles", "slate", "terrazzo", "concrete"],
  wall: ["white", "cream", "grey", "green", "blue", "clay", "tiles", "brick", "panel", "concrete"],
  ceiling: ["plaster", "grid", "boards", "concrete"],
};

/** The things of lib/furnish.ts that can be put into a room, compared in the same test too. */
const THINGS = ["Desk", "Table", "Chair", "Armchair", "Sofa", "Cabinet", "Shelves", "Wardrobe", "Bed", "Single bed", "Worktop", "Sink", "Fridge", "Toilet", "Washbasin", "Plant"];

const NO_ARGS = { type: "object", properties: {}, additionalProperties: false };

/**
 * Register every Buildings action with the runtime.
 *
 * :param actions: The runtime registry facade with a register(definition) method.
 */
export function registerActions(actions) {
  actions.register({
    name: "get_building",
    description: "Read the building on the Buildings page, in metres: the outside size, each floor's height, area, walls, doors and windows, its rooms with their areas and furniture, what to check about the rooms, and what the 3D view shows. Call it before answering about the building or changing it, and again in each turn: the visitor can also change the page. Ask with numbers true only to change something: that adds \"building\", every number the page is made of, which is long.",
    effect: "read",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        numbers: { type: "boolean", description: "true adds the building's own numbers, needed before a change." },
        floor: { type: "integer", minimum: 1, maximum: 200, description: "List the rooms of this floor, counted from the bottom, when the answer says that they are left out." },
      },
    },
    execute: looking((page, args) => page.getState(args)),
  });
  actions.register({
    name: "get_reading",
    description: "Read where the building on screen was read from and what to check in it (\"on_screen\": page and sheet of each floor, how many parts have little to back them, the first ones to check with their place, length and reason), and how far the drawing in the upload panel is (\"upload_panel\": its state, floors, warnings, money spent). It starts and stops nothing.",
    effect: "read",
    inputSchema: NO_ARGS,
    execute: looking((page) => page.getReading()),
  });
  actions.register({
    name: "show_sample",
    description: "Show one of the sample buildings, by its exact name. It replaces the building on screen; website_undo brings it back.",
    effect: "write",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["name"],
      properties: { name: { type: "string", enum: SAMPLES } },
    },
    execute: doing((page, args) => page.showSample(args.name), ({ name }) => `showed ${name}`),
  });
  actions.register({
    name: "change_numbers",
    description: "Change some of the building's numbers and keep the rest: a floor's height, a wall's thickness or place, a door's or window's size. Each change names a number by its place in \"building\" (website_get_building with numbers true), such as levels.0.height, wallThickness, levels.0.outline.1.0 or levels.1.openings.2.width, all counted from 0, and gives its new value in metres. Several changes are made together or not at all. Returns the new state, or ok false with the reason and nothing changed. website_undo reverses it.",
    effect: "write",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["changes"],
      properties: {
        changes: {
          type: "array", minItems: 1, maxItems: 400,
          items: {
            type: "object", additionalProperties: false, required: ["at", "to"],
            properties: { at: { type: "string", minLength: 1, maxLength: 120, description: "The number's place, such as levels.0.height." }, to: { type: "number", description: "Its new value, in metres." } },
          },
        },
      },
    },
    execute: doing((page, args) => page.changeNumbers(args.changes), renumbered),
  });
  actions.register({
    name: "set_building",
    description: "Replace the whole building, to add or take away a wall, door, window, room or floor; for other changes use website_change_numbers. Start from \"building\" in website_get_building with numbers true, change only what the visitor asked, and send the whole building back as JSON text. Metres throughout. Each level has name, height (floor to ceiling), outline (exterior wall centrelines, corner by corner), optional walls ([[x, y], [x, y], thickness?] inside walls) and openings ({wall, at, width, height, sill?, kind}: wall counts the outline sides from 0, then the inside walls; at is the distance along that wall; windows have a sill; a door may say how it opens with door (single, double, sliding, folding), hinge (start or end: the jamb nearer that end of the wall) and opens (left or right of the wall, looking from its start), left out when not known; tag is its mark on the drawing), and optional rooms ({name, number?, at: [x, y]}: a label at a point inside each room; the walls make the rooms, so when walls move, keep each label inside its room), and optional curves ({wall, bow}: a wall that is part of a circle, bow metres to the left of the straight line from its start to its end at its middle, negative to the right). An optional roof makes it pitched: {eaves, ridge, overhang?} in metres, eaves and ridge above the ground floor's floor, with one of along (\"x\" or \"y\": one ridge that way, a gable at each end), hip true (a slope from every wall) or wings true (a ridge and a gable for each wing); without it the roof is flat. Levels stack from the ground up. Returns the new state, or ok false with the reason and nothing changed. website_undo reverses it.",
    effect: "write",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["building"],
      // JSON text, as the page's Numbers box takes it: the runtime's schemas cannot describe the building's mixed lists
      properties: { building: { type: "string", minLength: 2, maxLength: 120000, description: "JSON text, in the form of \"building\" in website_get_building." } },
    },
    execute: doing((page, args) => page.setBuilding(args.building), () => "changed the building"),
  });
  actions.register({
    name: "set_view",
    description: "Change what the 3D view shows: roof false lifts the roof off to see inside, true puts it back; floors shows the bottom floors only; imagined true goes in and shows rooms as an image model painted them, false plain.",
    effect: "write",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        roof: { type: "boolean" },
        floors: { type: "integer", minimum: 1, maximum: 200 },
        imagined: { type: "boolean" },
      },
    },
    execute: doing((page, args) => page.setView(args), viewed),
  });
  actions.register({
    name: "set_surface",
    description: "Choose what the floor, walls or ceiling of a room look like, or of all rooms of its kind. Until then it shows what is usual, marked as assumed. Returns the rooms it changed, or why not. website_undo reverses it.",
    effect: "write",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["room", "side", "surface"],
      properties: {
        room: { type: "string", minLength: 1, maxLength: 80, description: "Its number or name, such as 201." },
        side: { type: "string", enum: Object.keys(SURFACES) },
        surface: { type: "string", enum: [...new Set(Object.values(SURFACES).flat()), "usual"], description: `${Object.entries(SURFACES).map(([side, all]) => `${side}: ${all.join(", ")}`).join("; ")}. usual: back to what is assumed.` },
        all: { type: "boolean", description: "true: every room of the same kind, such as all offices." },
      },
    },
    execute: doing((page, args) => page.setSurface(args), ({ room, side, surface, all }) => `chose ${surface === "usual" ? "the usual surface" : surface} for the ${side} of ${all ? `all rooms like ${room}` : room}`),
  });
  actions.register({
    name: "furnish",
    description: "Put furniture, fittings or the visitor's own objects into a room, or take them out. Each finds its own place, a chair at a desk, a mug on it. Returns how many were done and are there now, or why not. website_undo reverses it.",
    effect: "write",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["room", "thing"],
      properties: {
        room: { type: "string", minLength: 1, maxLength: 80, description: "Such as 201." },
        thing: { type: "string", minLength: 1, description: `${THINGS.join(", ")}, or one of your_objects.` },
        count: { type: "integer", minimum: 1, maximum: 50 },
        take_out: { type: "boolean" },
        height_m: { type: "number", minimum: 0.01, maximum: 30, description: "Of one of your_objects, only as the visitor said." },
      },
    },
    execute: doing((page, args) => page.furnish(args), ({ room, thing, count = 1, take_out: out }, { done } = {}) => `${out ? "took" : "put"} ${done ?? count} ${thing.toLowerCase()}${(done ?? count) === 1 || thing === "Shelves" ? "" : "s"} ${out ? "out of" : "into"} ${room}`),
  });
  actions.register({
    name: "take_to",
    description: "Stand the visitor inside the building and show them the way to a room or a door: arrows on the floor, and how far it is. For \"take me to\", \"where is\" and \"how do I get to\".",
    effect: "write",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["place"],
      properties: { place: { type: "string", minLength: 1, maxLength: 80, description: "A room's number or name, or a door's mark, such as 201, Open office or Door D4. For a name that several rooms have, the nearest." } },
    },
    execute: doing((page, args) => page.takeTo(args.place), ({ place }) => `showed the way to ${place}`),
  });
  actions.register({
    name: "undo",
    description: "Undo the assistant's last change to the building (a sample switch or new numbers), one step each call. It does not undo the visitor's own typing.",
    effect: "write",
    inputSchema: NO_ARGS,
    execute: doing((page) => page.undo(), () => "undid the last change"),
  });
}
