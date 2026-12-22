// "@parachute/frame": what a frame's code may import beside React and react-router. The built-in frame
// (default-frame.tsx) is written against exactly this, so a frame copied into a vault ("Make this mine") and changed
// there by the person or their agent can use every part the built-in one does, and replace any of them.
export { default as Launcher } from "./views/Launcher";
/** The launcher, by its step-2 name: a frame written against `Home` shows the launcher. */
export { default as Home } from "./views/Launcher";
export { default as VaultView } from "./views/VaultView";
/** The home of a bundle whose look is "notes" that leaves Vault out: every vault's notes in one list, a search across them, a new note. */
export { default as NotesHome } from "./views/NotesHome";
export { default as NoteRoute } from "./views/NoteRoute";
export { default as NoteView } from "./views/NoteView";
export { default as NoVault } from "./views/NoVault";
export { default as Sheet } from "./open/Sheet";
export { closeSheet, installLongPress, openSheet } from "./open/sheetState";
export { useOpenWith } from "./open/useOpenWith";
export { Bar } from "../ui/Bar";
/** The parts applets have (docs/WRITE-AN-APPLET.md), for a frame of the person's too. */
export { Card, Choice, Days, Empty, Field, List, Said } from "../kit/parts";
export { Figure, Meter, Row, Tag } from "../kit/parts-figures";
export { Icon } from "../kit/icons";
export { ChipGroup, Mark, Split, StatGrid, Switch } from "../kit/parts-v2";
export { Board, Callout, Facts, Lead, Month, Section, Timeline } from "../kit/parts-compose";
export { Bars, Ring, Spark, Trend } from "../kit/parts-charts";
export { Fields, Table } from "../kit/parts-data";
export { Button, Loading, Page, Pages, Problem, Record, Search, still, Tabs, toast, useTranscripts, voiceNote, Write } from "../kit/screen";
export { num, when } from "../kit/when";
export { Drawer } from "../kit/drawer";
export { Markdown, Note } from "../kit/parts-note";
export { Attach, Attachment, Attachments, Gallery, Player, useAttachments } from "../kit/attachments";
export { pinApplet, readerFor, startApplet, useApplets, useDefaults, useHome, useShownAgain, useVault, useVaultQuery, useVaults } from "./data";
export { call } from "./bridge";
/** In a frame's own `Bar` (the navigation, docs/NAVIGATION.md): the bar's places and where the person is. */
export { useBar } from "./barData";
export { folderOf, noteHref, titleOf } from "../vault/notes";
