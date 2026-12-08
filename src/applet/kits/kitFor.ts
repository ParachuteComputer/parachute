// The kit a TSX/JSX applet's frame gets, from its code and the code it imports: React with the parts (with the note
// renderer when it imports `Note`), and the YAML parser before it when it imports `yaml`.
import reactKitSource from "virtual:react-kit";
import reactNoteKitSource from "virtual:react-note-kit";
import yamlKitSource from "virtual:yaml-kit";
import { usesNote, usesYaml } from "../code";

export const kitFor = (...sources: string[]): string =>
  `${sources.some(usesYaml) ? `${yamlKitSource};\n` : ""}${sources.some(usesNote) ? reactNoteKitSource : reactKitSource}`;
