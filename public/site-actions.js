// Registers the Buildings page's operations with the agent runtime. agent-manifest.json loads this module through
// "actions.module"; the names in "actions.agentTools" reach the model as website_<name>.
// Each action calls the object the Buildings page puts on window.ModelShop while it is open (app/buildings/page.tsx),
// so the assistant and the page share one set of rules. A refusal is {ok: false, reason} with nothing changed.

const NOT_OPEN = {
  ok: false,
  reason: "The Buildings page is not open, so there is no building to work on. Ask the visitor to open Buildings in the menu at the top of the page.",
};

/**
 * Wrap a page operation so it refuses, instead of failing, when the Buildings page is not open.
 *
 * :param run: Takes the page object and the validated arguments.
 * :return: The action's execute function.
 */
const onPage = (run) => (args) => {
  const page = globalThis.ModelShop?.page;
  return page ? run(page, args ?? {}) : NOT_OPEN;
};

const NO_ARGS = { type: "object", properties: {}, additionalProperties: false };

/**
 * Register every Buildings action with the runtime.
 *
 * :param actions: The runtime registry facade with a register(definition) method.
 */
export function registerActions(actions) {
  actions.register({
    name: "get_building",
    description: "Read the building on the Buildings page: its numbers (\"building\", in metres), each floor's height, area, walls, doors and windows, its rooms with their areas, what to check about the rooms, the outside size, what the 3D view shows, and the sample names. Call it before answering about the building or changing it, and again in each turn: the visitor can also change the page.",
    effect: "read",
    inputSchema: NO_ARGS,
    execute: onPage((page) => page.getState()),
  });
  actions.register({
    name: "get_reading",
    description: "Read where the building on screen was read from and what to check in it (\"on_screen\": page and sheet of each floor, how many parts have little to back them, the first ones to check with their place, length and reason), and how far the drawing in the upload panel is (\"upload_panel\": its state, floors, warnings, money spent). It starts and stops nothing.",
    effect: "read",
    inputSchema: NO_ARGS,
    execute: onPage((page) => page.getReading()),
  });
  actions.register({
    name: "show_sample",
    description: "Show one of the sample buildings, by its exact name from \"samples\" in website_get_building. It replaces the building on screen; website_undo brings it back.",
    effect: "write",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["name"],
      properties: { name: { type: "string", minLength: 1, maxLength: 120, description: "A sample name, exactly as website_get_building lists it." } },
    },
    execute: onPage((page, args) => page.showSample(args.name)),
  });
  actions.register({
    name: "set_building",
    description: "Replace the building with changed numbers, checked by the same rules as the page's Numbers box. Start from \"building\" in website_get_building, change only what the visitor asked, and send the whole building back as JSON text. Metres throughout. Each level has name, height (floor to ceiling), outline (exterior wall centrelines, corner by corner), optional walls ([[x, y], [x, y], thickness?] inside walls) and openings ({wall, at, width, height, sill?, kind}: wall counts the outline sides from 0, then the inside walls; at is the distance along that wall; windows have a sill; a door may say how it opens with door (single, double, sliding, folding), hinge (start or end: the jamb nearer that end of the wall) and opens (left or right of the wall, looking from its start), left out when not known; tag is its mark on the drawing), and optional rooms ({name, number?, at: [x, y]}: a label at a point inside each room; the walls make the rooms, so when walls move, keep each label inside its room), and optional curves ({wall, bow}: a wall that is part of a circle, bow metres to the left of the straight line from its start to its end at its middle, negative to the right). An optional roof makes it pitched: {eaves, ridge, overhang?} in metres, eaves and ridge above the ground floor's floor, with one of along (\"x\" or \"y\": one ridge that way, a gable at each end), hip true (a slope from every wall) or wings true (a ridge and a gable for each wing); without it the roof is flat. Levels stack from the ground up. Returns the new state, or ok false with the reason and nothing changed. website_undo reverses it.",
    effect: "write",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["building"],
      // JSON text, as the page's Numbers box takes it: the runtime's schemas cannot describe the building's mixed lists
      properties: { building: { type: "string", minLength: 2, maxLength: 120000, description: "The whole building as JSON text, in the same form as \"building\" in website_get_building." } },
    },
    execute: onPage((page, args) => page.setBuilding(args.building)),
  });
  actions.register({
    name: "set_view",
    description: "Change what the 3D view shows: roof false lifts the roof off to see inside, true puts it back; floors shows the bottom floors only, from 1 to all of them. Changes no numbers.",
    effect: "write",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        roof: { type: "boolean", description: "true shows the roof, false lifts it off." },
        floors: { type: "integer", minimum: 1, maximum: 200, description: "How many floors to show, counted from the bottom." },
      },
    },
    execute: onPage((page, args) => page.setView(args)),
  });
  actions.register({
    name: "undo",
    description: "Undo the assistant's last change to the building (a sample switch or new numbers), one step each call. It does not undo the visitor's own typing.",
    effect: "write",
    inputSchema: NO_ARGS,
    execute: onPage((page) => page.undo()),
  });
}
