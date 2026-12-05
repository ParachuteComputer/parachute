# Switching to Parachute (historical note)

Parachute originally carried personal/Uni applets in-repo during the migration from the Uni app (0.5.1). As of T-582
(Wave 1), personal applets live directly in users' Parachute vaults rather than in `ParachuteComputer/parachute`, while
the repository stays focused on the thin platform: shell, applet runtime/kit, permission-gated protocol services
(Nostr relays, NIP-98 / token HTTP services, ATProto/Techne), Notion import, and official applets.

See [PARITY.md](PARITY.md) for the platform capability summary and [design/SERVICES.md](design/SERVICES.md) for the
service broker architecture.
