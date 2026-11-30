import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import {
  readThemePreference, resolveTheme, saveThemePreference, THEME_BOOTSTRAP_SCRIPT, THEME_STORAGE_KEY,
} from "../src/lib/theme.ts";
import { themedDiagram } from "../src/lib/diagram-theme.ts";

function storage(value = null) {
  const data = new Map(value === null ? [] : [[THEME_STORAGE_KEY, value]]);
  return { getItem: key => data.get(key) ?? null, setItem: (key, next) => data.set(key, next),
    removeItem: key => data.delete(key) };
}

function firstPaint(saved, systemDark, blocked = false) {
  let theme;
  const browser = { document: { documentElement: { setAttribute: (_, value) => { theme = value; } } },
    matchMedia: () => ({ matches: systemDark }), localStorage: saved };
  if (blocked) Object.defineProperty(browser, "localStorage", { get() { throw Error("blocked"); } });
  vm.runInNewContext(THEME_BOOTSTRAP_SCRIPT, browser);
  return theme;
}

test("first paint and runtime agree for saved themes, system choices and invalid storage", () => {
  for (const saved of [null, "light", "dark", "system", "invalid", '<script>']) {
    for (const systemDark of [false, true]) {
      const browser = storage(saved);
      const expected = resolveTheme(readThemePreference(browser), systemDark);
      assert.equal(firstPaint(browser, systemDark), expected);
    }
  }
});

test("blocked storage still follows system before paint and never breaks a theme change", () => {
  assert.equal(firstPaint(storage(), true, true), "dark");
  assert.equal(firstPaint(storage(), false, true), "light");
  const blocked = { getItem() { throw Error("blocked"); }, setItem() { throw Error("blocked"); },
    removeItem() { throw Error("blocked"); } };
  assert.equal(readThemePreference(blocked), "system");
  assert.doesNotThrow(() => saveThemePreference("dark", blocked));
  assert.doesNotThrow(() => saveThemePreference("system", blocked));
});

test("explicit choices persist while Auto removes the override and tracks system changes", () => {
  const browser = storage();
  saveThemePreference("dark", browser);
  assert.equal(readThemePreference(browser), "dark");
  assert.equal(resolveTheme(readThemePreference(browser), false), "dark");
  saveThemePreference("light", browser);
  assert.equal(firstPaint(browser, true), "light");
  saveThemePreference("system", browser);
  assert.equal(browser.getItem(THEME_STORAGE_KEY), null);
  assert.equal(firstPaint(browser, true), "dark");
  assert.equal(firstPaint(browser, false), "light");
});

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
const variables = block => Object.fromEntries([...block.matchAll(/--([a-z-]+):\s*(#[a-f\d]+)/gi)]
  .map(([, name, value]) => [name, value]));
const light = variables(css.match(/:root\s*\{([^}]+)\}/)[1]);
const dark = { ...light, ...variables(css.match(/:root\[data-theme="dark"\]\s*\{([^}]+)\}/)[1]) };

function contrast(a, b) {
  const luminance = hex => {
    const channels = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255)
      .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
    return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
  };
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + .05) / (values[1] + .05);
}

test("both palettes keep body, controls and semantic status text readable", () => {
  for (const [theme, palette] of [["light", light], ["dark", dark]]) {
    for (const [foreground, background] of [
      ["ink", "paper"], ["muted", "surface"], ["blue", "paper"], ["blue", "surface"],
      ["action-ink", "acid"], ["selected-ink", "selected-bg"], ["on-blue", "blue"],
      ["planned-ink", "planned-bg"], ["partial-ink", "partial-bg"],
      ["working-ink", "working-bg"], ["closed-ink", "closed-bg"], ["success-ink", "success-bg"],
    ]) {
      assert.ok(contrast(palette[foreground], palette[background]) >= 4.5,
        `${theme}: ${foreground} on ${background} must have at least 4.5:1 contrast`);
    }
  }
});

test("diagram themes replace light class colors while preserving meaning and unrelated styles", () => {
  const colors = { ink: dark.ink, muted: dark.muted, paper: dark.paper, surface: dark.surface,
    blue: dark.blue, plannedBg: dark["planned-bg"], plannedBorder: dark["planned-border"],
    plannedInk: dark["planned-ink"], partialBg: dark["partial-bg"], partialInk: dark["partial-ink"],
    workingBg: dark["working-bg"], workingBorder: dark["working-border"], workingInk: dark["working-ink"],
    closedBg: dark["closed-bg"], closedInk: dark["closed-ink"] };
  const source = "flowchart LR\nA -.-> B\nclass B planned\nclassDef planned fill:#fff8e7,color:#713f12\nclassDef custom stroke-width:4px";
  const themed = themedDiagram(source, colors);
  assert.ok(themed.includes("A -.-> B\nclass B planned"));
  assert.ok(themed.includes("classDef custom stroke-width:4px"));
  assert.ok(!themed.includes("#fff8e7"));
  assert.equal(themed.match(/classDef planned /g).length, 1);
  assert.ok(themed.includes(`fill:${dark["planned-bg"]}`));
  assert.ok(themed.includes("stroke-dasharray:6 4"));
  for (const name of ["partial", "working", "closed", "boundary"]) assert.ok(themed.includes(`classDef ${name} `));
});
