// The parts of sucrase's own parser checkFrame.ts reads a frame's tokens with (sucrase 3.35, the app's compiler,
// applet/code.ts). Its package types them under dist/types, not beside these modules: typed here, as much as is used.
declare module "sucrase/dist/esm/parser/index.js" {
  export function parse(input: string, isJSXEnabled: boolean, isTypeScriptEnabled: boolean, isFlowEnabled: boolean): { tokens: { type: number; start: number; end: number }[] };
}
declare module "sucrase/dist/esm/parser/tokenizer/types.js" {
  export const TokenType: { readonly string: number; readonly name: number; readonly parenL: number; readonly dot: number; readonly questionDot: number; readonly _import: number; readonly _export: number; readonly backQuote: number; readonly template: number; readonly semi: number; readonly comma: number; readonly eq: number };
}
