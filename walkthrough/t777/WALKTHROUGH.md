# T-777: groups in Applets, and the bar's polish

What's being judged: groups in **Applets** that hold any applet (pinned or not, from any vault), how you edit them,
and three small bar fixes (one highlight while a group is open, the Cook icon, the spacing at the right end).

Run: `PARACHUTE_CORE=<core 0.9> SHOTS=walkthrough/t777 npx playwright test --project=phone e2e/appletgroups.spec.ts`
(a real hub on loopback; the seeded vaults have Recipe box and Cook mode in `kitchen`, Post in `letters`).

1. **Applets with a group** — `e2e-01-applets-grouped.png`.
   "Kitchen is a group in your setup. It holds Recipe box, Cook mode, and Post from another vault. Only Recipe box is
   pinned, so the bar shows just that one."
2. **Edit and long-press** — no shot; the spec does it.
   "Edit, beside the name, renames the group, adds an applet, moves it, or ungroups. Long-press an applet to move it or take it out."
3. **New group** — `e2e-02-new-group-sheet.png`, then `e2e-03-applets-two-groups.png`.
   "New group: name it, tick the applets, Create. Every device that opens this setup sees the same groups."
4. **Settings → Your setup → Applet groups** — `phone-light-03-settings-setup.png`.
   "The same changes, with buttons, in Settings."
5. **The bar with a group open** — `phone-daylight-02-bar-group-open.png`, `phone-light-02-bar-group-open.png`.
   "With Kitchen open, only Kitchen is lit, not Applets as well. Cook is a line icon now, and Applets and Settings sit
   evenly at the right end, behind a thin divider."

Desktop and Dark shots (`desktop-*`, `phone-dark-*`) show the same screens at 1280 × 800 and in the dark theme.
