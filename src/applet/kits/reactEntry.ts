// React for TSX/JSX applets, with the parts, bundled once to an IIFE string (the `virtual:react-kit` Vite plugin) that
// the app puts in the frame of an applet written as a module. It sets `window.__ParachuteModules`, which the module
// loader (code.ts) serves as the module's imports; `parts` joins the `parachute` import. Without the note renderer:
// an applet that imports `Note` gets reactNoteEntry.ts instead.
import { Card, Choice, Days, Empty, Field, List, Said, useSaved } from "../../kit/parts";
import { Button, Loading, Page, Pages, Problem, Record, Search, still, Tabs, toast, useTranscripts, voiceNote, Write } from "../../kit/screen";
import { num, when } from "../../kit/when";
import { Fields, Table } from "../../kit/parts-data";
import { useTheme } from "../../kit/useTheme";
import { Drawer } from "../../kit/drawer";
import { Link, Linked, link } from "../../kit/links";
import { Figure, Meter, Row, Tag } from "../../kit/parts-figures";
import { Icon } from "../../kit/icons";
import { ChipGroup, Mark, Split, StatGrid, Switch } from "../../kit/parts-v2";
import { Board, Callout, Facts, Lead, Month, Section, Timeline } from "../../kit/parts-compose";
import { Bars, Ring, Spark, Trend } from "../../kit/parts-charts";
import { settings, useSettings } from "../../kit/settings";
import { useQueued } from "../../kit/queued";
import { Attach, Attachment, Attachments, Gallery, Player, useAttachments } from "../../kit/attachments";
import { setModules } from "./modules";

function Note() {
  throw new Error("Note isn't loaded here: import it by name (import { Note } from \"parachute\")");
}
function Markdown() {
  throw new Error("Markdown isn't loaded here: import it by name (import { Markdown } from \"parachute\")");
}
setModules({ Button, Card, Choice, Days, Drawer, Empty, Field, Fields, Table, Link, Linked, List, Loading, Markdown, Note, Page, Problem, Record, Said, Search, Tabs, Write, link, toast, useSaved, useTheme, useTranscripts, voiceNote, when, still, Pages, Figure, Tag, Meter, Row, Icon, StatGrid, Switch, ChipGroup, Split, Mark, settings, useSettings, useQueued, Attachments, Attachment, Gallery, Player, Attach, useAttachments, Section, Lead, Callout, Facts, Spark, Bars, Ring, num, Trend, Board, Timeline, Month });
