# T-584: a Field that hides what is typed

Run: `npm run build && npx vite preview`, open `/parts`, scroll to **Field**. For Daylight, run
`localStorage["parachute.screen.v1"] = "daylight"` in the console and reload; Light and Dark follow the system.

1. **Daylight, phone (01).** Under "Add a book" is a new example, "API token". What's pasted shows as dots, with Show
   beside it. *"An applet asking for a token now writes `secret` on its Field, and what's typed stays hidden."*
2. **Show (02).** Tap Show: the token reads plainly and the button says Hide. *"Show lets you check what you pasted."*
3. **Save.** Tap Save: the line empties, goes back to dots, and the toast says "Token saved". *"Once it's saved, the
   next one starts hidden again."*
4. **Light and Dark, phone and computer (03–12).** The same part in each look. *"Same part in every look; on a phone
   each control is at least 44px to tap."*
