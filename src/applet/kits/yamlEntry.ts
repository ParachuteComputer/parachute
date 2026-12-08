// The YAML parser (the `yaml` package) for an applet that imports it, bundled to an IIFE (`virtual:yaml-kit`) that sets
// `window.__ParachuteYaml`, which the module loader (code.ts) serves as `yaml`. Only a frame whose code imports yaml
// gets it (kitFor.ts): the others stay as light as before.
import * as yaml from "yaml";

(window as unknown as { __ParachuteYaml: unknown }).__ParachuteYaml = Object.freeze({ ...yaml });
