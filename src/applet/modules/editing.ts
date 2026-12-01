// editing module: whether the person has words typed into the applet that are still in a field (the kit tells, when it
// changes). The shell holds back a newer version of an open applet while they do, so taking it never wipes what they
// typed (AppletScreen, sims FINDINGS row 12). Asked by the kit itself, not by applet code: it is one yes or no, it
// grants nothing, and an applet that says it wrongly only changes when its own newer version shows.
//   editing.now({editing})
import { hasOnly, plain } from "../contract.ts";
import type { UniModule } from "../router.ts";

export function createEditingModule(onEditing: (editing: boolean) => void): UniModule {
  return {
    namespace: "editing",
    methods: {
      now: {
        cap: null,
        validate: (p) => (plain(p) && hasOnly(p, ["editing"]) && typeof p.editing === "boolean" ? { ok: true, value: p.editing } : { ok: false }),
        run: async (editing: boolean) => { onEditing(editing); return null; },
      },
    },
  };
}
