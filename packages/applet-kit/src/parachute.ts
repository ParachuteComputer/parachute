// `import … from "parachute"` on a website (vite.ts points the name here): the kit's parts, as the frame's React kit
// gives them (src/applet/kits/reactNoteEntry.ts), and the calls a folder applet uses (web.ts).
import "../../../src/kit/base.css";
export { Card, Choice, Days, Empty, Field, List, Said, useSaved } from "../../../src/kit/parts.tsx";
export { Figure, Meter, Row, Tag } from "../../../src/kit/parts-figures.tsx";
export { Icon } from "../../../src/kit/icons.tsx";
export { ChipGroup, Mark, Split, StatGrid, Switch } from "../../../src/kit/parts-v2.tsx";
export { Button, Loading, Page, Pages, Problem, Record, Search, still, Tabs, toast, useTranscripts, voiceNote, Write } from "../../../src/kit/screen.tsx";
export { num, when } from "../../../src/kit/when.ts";
export { Board, Callout, Facts, Lead, Month, Section, Timeline } from "../../../src/kit/parts-compose.tsx";
export { Bars, Ring, Spark, Trend } from "../../../src/kit/parts-charts.tsx";
export { settings, useSettings } from "../../../src/kit/settings.ts";
export { useQueued } from "../../../src/kit/queued.ts";
export { Fields, Table } from "../../../src/kit/parts-data.tsx";
export { Markdown, Note } from "../../../src/kit/parts-note.tsx";
export { Attach, Attachment, Attachments, Gallery, Player, useAttachments } from "../../../src/kit/attachments.tsx";
export { useTheme } from "../../../src/kit/useTheme.ts";
export { Drawer } from "../../../src/kit/drawer.tsx";
export { Link, Linked, link } from "../../../src/kit/links.tsx";
export { app, jobs, launch, onBack, onFresh, onLaunch, onQueued, onOpen, onProps, onReach, onShown, props, reach, ready, saved, services, shown, signal, storage, techne, theme, vault, vaults, voice } from "./web.ts";
