// The React kit with the note renderer (`virtual:react-note-kit`): what an applet that imports `Note` or `Markdown` gets.
import { Card, Choice, Days, Empty, Field, List, Said, useSaved } from "../../kit/parts";
import { Button, Loading, Page, Pages, Problem, Record, Search, still, Tabs, toast, useTranscripts, voiceNote, Write } from "../../kit/screen";
import { num, when } from "../../kit/when";
import { Fields, Table } from "../../kit/parts-data";
import { Markdown, Note } from "../../kit/parts-note";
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

setModules({ Button, Card, Choice, Days, Drawer, Empty, Field, Fields, Table, Link, Linked, List, Loading, Markdown, Note, Page, Problem, Record, Said, Search, Tabs, Write, link, toast, useSaved, useTheme, useTranscripts, voiceNote, when, still, Pages, Figure, Tag, Meter, Row, Icon, StatGrid, Switch, ChipGroup, Split, Mark, settings, useSettings, useQueued, Attachments, Attachment, Gallery, Player, Attach, useAttachments, Section, Lead, Callout, Facts, Spark, Bars, Ring, num, Trend, Board, Timeline, Month });
