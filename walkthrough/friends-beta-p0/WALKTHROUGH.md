# Friends beta P0 polish: walkthrough

What's judged: the selected note in Vault reads clearly in Daylight, the guide link is easy to tap, and the newcomer copy is plain.

Run: `npm run bench -- applets/vault.tsx --themes daylight,light --shots <dir>` (Vault on a vault in memory, in the real sealed frame). The other screens (first vault, sign-in return, Connect your AI) need a sign-in; their tests show them (`npx vitest run src/views`).

1. **Daylight, a note open** (`01-vault-selected-daylight.png`). The selected row is black with white words and a white bar. Before, with the pointer or a tap still on it, it was white on white: the row was gone.
2. **Light, the same note** (`02-vault-selected-light.png`). Same look as before: a soft tint and the accent bar.
3. **An empty vault on a phone** (`03-empty-vault-guide-link.png`). "Read the five-minute guide" is now a full 44px tap.
4. **Naming the first vault.** The box suggests `notes`. Typing "My Notes" says "It will be called my-notes" before you press Make. One letter says it needs two.
5. **Plainer words.** The key sheet says "use the key above as its access token" instead of "Bearer token". Connect your AI says "custom connector" without "MCP server", and its guide link opens and copies. An updated applet says "This applet was updated since you allowed it." A signed-in phone sent to Cloud's website gets an **Open Parachute Cloud** button.
