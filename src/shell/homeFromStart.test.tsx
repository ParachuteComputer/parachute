// The starting layout's move from `/` to its home never takes the place of a tap that moved the person on first (T-601:
// on CI a tap on Applets as the settings landed opened Vault, e2e/bundles.spec.ts).
// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { BrowserRouter } from "react-router";
import HomeFromStart from "./homeFromStart";

const HOME = "/v/kitchen/a/parachute%3Avault";

/** A tap on the bar's Applets, landing after the render that decided the move and before its effect runs. */
let tapped = false;
function TapLandsNow() {
  if (!tapped) { tapped = true; window.history.pushState(null, "", "/applets"); }
  return null;
}

beforeEach(() => { window.history.replaceState(null, "", "/"); tapped = false; });
afterEach(() => { cleanup(); });

it("at `/` with nothing touched, it goes to the home in place of `/`", () => {
  render(<BrowserRouter><HomeFromStart to={HOME} /></BrowserRouter>);
  expect(window.location.pathname).toBe(HOME);
});

it("a tap that moved the address on before its effect ran stays where it led", () => {
  render(<BrowserRouter><TapLandsNow /><HomeFromStart to={HOME} /></BrowserRouter>);
  expect(window.location.pathname).toBe("/applets");
});
