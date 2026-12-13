// What both React kits set: React, ReactDOM and the JSX runtime as imports, and the parts that join `parachute`.
import React from "react";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";
import * as JSXRuntime from "react/jsx-runtime";

export { PART_LEVEL, PART_NAMES, type PartName } from "./partLevel.ts";
import type { PartName } from "./partLevel.ts";

export function setModules(parts: Record<PartName, unknown>) {
  (window as unknown as { __ParachuteModules: unknown }).__ParachuteModules = Object.freeze({
    react: React, "react-dom": ReactDOM, "react-dom/client": ReactDOMClient, "react/jsx-runtime": JSXRuntime, parts: Object.freeze({ ...parts }),
  });
}
