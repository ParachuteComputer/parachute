// back module: an applet with screens of its own holds Back (the kit's `onBack`, docs/WRITE-AN-APPLET.md). While it holds
// it, the app's Back (the bar's ‹, Android's Back) goes to the applet, which closes its own screen, and the person stays.
// Asked by the kit, not by applet code: `depth` is how many it holds (0: none). Nothing is granted, and the shell decides
// how many Backs to give (AppletScreen: one each time it holds more during a tap in it, at most MAX_BACKS), so Backs
// past those leave, and ⋯ Stop always does.
// `label` names the screen Back goes to (the one under the newest held: "Kitchen"), for the bar's ‹.
//   back.hold({depth, label?})
import { hasOnly, plain } from "../contract.ts";
import type { UniModule } from "../router.ts";

export const MAX_BACK_DEPTH = 100;
/** The most Backs an applet may hold that it was given (one for each screen it opened during a tap). */
export const MAX_BACKS = 8;

export function createBackModule(onHold: (depth: number, label: string | null) => void): UniModule {
  return {
    namespace: "back",
    methods: {
      hold: {
        cap: null,
        validate: (p) => (plain(p) && hasOnly(p, ["depth", "label"]) && Number.isInteger(p.depth) && (p.depth as number) >= 0 && (p.depth as number) <= MAX_BACK_DEPTH
          && (p.label === undefined || p.label === null || (typeof p.label === "string" && p.label.length <= 80))
          ? { ok: true, value: { depth: p.depth as number, label: typeof p.label === "string" && p.label.trim() ? p.label.trim() : null } } : { ok: false }),
        run: async ({ depth, label }: { depth: number; label: string | null }) => { onHold(depth, label); return null; },
      },
    },
  };
}
