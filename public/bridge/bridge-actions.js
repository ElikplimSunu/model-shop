// What the assistants of other websites may do with Model Shop, through the bridge: bridge/agent-manifest.json names this file.
// It runs in the browser of whoever asked the other site, in a hidden frame of this one, which has no page: nothing that
// somebody does on Model Shop can be seen from here. The visitor is asked before the other site's assistant calls.
import { DRAW } from "../site-actions.js";

/**
 * Share the one action that other sites may use, which reads nothing of anybody and changes nothing.
 *
 * :param actions: The runtime registry facade with a register(definition) method.
 */
export function registerActions(actions) {
  actions.register({
    name: "draw_rooms",
    description: "Draw a building from rooms and their inside sizes, in metres. Their places, walls, a hall, a way into every room, windows, stairs and furniture are added by rules; \"assumed\" in the answer says what nobody asked for. Returns each room's area, doors and windows, the outside sizes, and a link that opens the building in 3D to walk through. Refused, with the reason, when rooms overlap or stand apart.",
    effect: "read",
    availability: "bridge",
    callerOrigins: ["*"],
    inputSchema: DRAW,
    execute: async (args) => (await import("./drawn.js")).draw(args, new URL("../", import.meta.url).href), // drawn.js: tools/build_bridge.mjs makes it from lib/bridge.ts
  });
}
