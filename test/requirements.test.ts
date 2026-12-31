import path from "node:path";
import { Ajv } from "ajv";
import { describe, expect, test } from "vitest";
import type { CopyReader } from "../dist/types.js";
import { brief, changes, cli, commit, compare, component, git, readText, repo, run, write } from "./fixture.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const PLUGIN = path.join(ROOT, "examples/vue-plugin.mjs");
const { default: vue } = (await import("../examples/vue-plugin.mjs" as string)) as { default: CopyReader };
const file = "src/CheckoutButton.tsx";

test("F1: types and conditions are never shown as wording", async () => {
  const code = (type: string, status: string, classes: string): string => component(`<div className="${classes}">{status === "${status}" && <Icon />}</div>`, "Card", `const pick = (list as Array<"${type}">).length < 5;`);
  expect(await changes({ [file]: code("Not paid", "Not paid", "p-2 text-sm") }, { [file]: code("Paid late", "Paid late", "p-4 text-lg") })).toEqual([]);
});

test("F2: a changed placeholder and a text for screen readers are listed", async () => {
  const input = (hint: string, label: string): string => component(`<input placeholder="${hint}" aria-label="${label}" />`);
  expect(await changes({ [file]: input("Name", "Your name") }, { [file]: input("Full name", "Your full name") })).toEqual([
    "Checkout button | Placeholder | Name -> Full name", "Checkout button | Screen reader text | Your name -> Your full name",
  ]);
});

test("F3: nested keys, a new one and a removed one. Other languages are counted", async () => {
  const [en, de] = ["locales/en/checkout.json", "locales/de/checkout.json"];
  const report = await compare(
    { [en]: '{ "form": { "pay": "Pay now", "old": "Goodbye" } }', [de]: '{ "form": { "pay": "Jetzt zahlen" } }' },
    { [en]: '{ "form": { "pay": "Complete purchase", "hint": "No charge today" } }', [de]: '{ "form": { "pay": "Kauf abschließen" } }' },
  );
  expect(report.changes.map(brief).sort()).toEqual(["Checkout, form | hint | (new) -> No charge today", "Checkout, form | old | Goodbye -> (removed)", "Checkout, form | pay | Pay now -> Complete purchase"]);
  expect(report.otherLanguages).toEqual([{ language: "de", texts: 1 }]);
});

test("F4: a changed button shows both versions on one line", async () => {
  const dir = repo({ [file]: component("<button>Pay now</button>") }, { [file]: component("<button>Complete purchase</button>") });
  const { stdout, code } = await cli(["--base", "main"], dir);
  expect(stdout).toContain("1 wording change\n\nCheckout button\n  Button  Pay now  →  Complete purchase\n");
  expect(code).toBe(0);
  expect((await cli(["--base", "main", "--exit-code"], dir)).code).toBe(1);
});

describe("F5: text that only moved is no change", () => {
  const card = component("<div><h2>Your order</h2><button>Pay now</button></div>", "OrderCard");
  test("to another file, with and without other code", async () => {
    expect(await changes({ "src/a.tsx": card }, { "src/a.tsx": null, "src/cards/order.tsx": card })).toEqual([]);
    expect(await changes({ "src/a.tsx": card, "src/b.tsx": component("<p>Other page</p>", "Other") }, { "src/a.tsx": component("<OrderCard />", "Page"), "src/b.tsx": `${component("<p>Other page</p>", "Other")}\n${card}` })).toEqual([]);
  });

  test("into another element, and from the code into a translation file", async () => {
    expect(await changes({ [file]: component("<div><p>One text</p><p>Two texts</p></div>") }, { [file]: component("<main><section><p>Two texts</p></section><p>One text</p></main>") })).toEqual([]);
    expect(await changes({ [file]: component("<button>Pay now</button>"), "locales/en.json": "{}" }, { [file]: component('<button>{t("pay")}</button>'), "locales/en.json": '{ "pay": "Pay now" }' })).toEqual([]);
  });
});

test("F6: a variable is a part of the text, and another name for it is not counted", async () => {
  expect(await changes({ [file]: component("<p>Hi {name}</p>") }, { [file]: component("<p>Hello {name}</p>") })).toEqual(["Checkout button | Text | Hi {name} -> Hello {name}"]);
  const { changes: counted, variables } = await compare({ [file]: component("<p>Hi {name}</p>") }, { [file]: component("<p>Hi {user.firstName}</p>") });
  expect([counted, variables.map(brief)]).toEqual([[], ["Checkout button | Text | Hi {name} -> Hi {firstName}"]]);
});

test("F7: it says when nothing changed", async () => {
  const dir = repo({ [file]: component("<p>Hi</p>") }, { [file]: component('<p className="p-2">Hi</p>') });
  expect((await cli(["--base", "main"], dir)).stdout).toBe("No wording changes\n\nRead 1 changed file.\n");
});

test("F9: a file with a mistake is mentioned, also when only the old version has it", async () => {
  const [good, bad] = [component("<p>Hi</p>"), "export const Card = () => <p>Hi</div>;\n"];
  const [now, before] = await Promise.all([compare({ [file]: good }, { [file]: bad }), compare({ [file]: bad }, { [file]: good })]);
  expect(now.notRead).toEqual([{ file, problem: expect.stringContaining("closing tag") }]);
  expect(before.notRead).toEqual([{ file, problem: expect.stringMatching(/^The old version: .*closing tag/) }]);
  expect([now.changes, before.changes]).toEqual([[], []]);
});

describe("F10: plugins", () => {
  const page = (title: string, hint: string): string => `<script setup>\nconst name = "Not wording"\n</script>\n<template>\n  <div class="Big box">\n    <h1>${title}</h1>\n    <p>\n      Hello {{ user.name }}, read the <a href="/terms">terms</a>.\n    </p>\n    <input placeholder="${hint}">\n  </div>\n</template>\n`;
  test("the sample plugin for Vue", async () => {
    const [before, after] = [{ "src/Checkout.vue": page("Pay", "Name") }, { "src/Checkout.vue": page("Complete purchase", "Full name") }];
    expect(vue.read(page("Pay", "Name"), "src/Checkout.vue").map(({ kind, text, line }) => [kind, text, line])).toEqual([["Heading", "Pay", 6], ["Text", "Hello {name}, read the terms.", 8], ["Placeholder", "Name", 10]]);
    expect(await changes(before, after, { plugins: [vue] })).toEqual(["Checkout | Heading | Pay -> Complete purchase", "Checkout | Placeholder | Name -> Full name"]);
    const { stdout } = await cli(["--base", "main", "--plugin", PLUGIN], repo(before, after));
    expect(stdout).toContain("2 wording changes");
    expect((await compare(before, after)).notKnown).toEqual([{ extension: ".vue", files: 1 }]);
  });

  test("something that is not a plugin", async () => {
    const dir = repo({ "a.txt": "a", "bad.mjs": "export default { extensions: ['vue'] };\n" });
    expect((await cli(["--base", "main", "--plugin", "bad.mjs"], dir)).stderr).toContain('bad.mjs is not a plugin. Its default export needs "extensions"');
    expect((await cli(["--base", "main", "--plugin", "none.mjs"], dir)).stderr).toContain("Could not load the plugin none.mjs");
  });
});

test("only what the branch changed is listed, with and without a commit", async () => {
  const dir = repo({ [file]: component("<p>Hi</p>"), "src/Other.tsx": component("<p>Old</p>", "Other") }, { [file]: component("<p>Hello</p>") });
  git(dir, "checkout", "--quiet", "main");
  write(dir, { "src/Other.tsx": component("<p>Somebody else</p>", "Other") });
  commit(dir, "newer on main");
  git(dir, "checkout", "--quiet", "change");
  write(dir, { "src/New.tsx": component("<p>Not committed</p>", "NewCard") });
  expect((await run(dir, { base: "main" })).changes.map(brief)).toEqual(["Checkout button | Text | Hi -> Hello", "New card | Text | (new) -> Not committed"]);
  expect((await run(path.join(dir, "src"), { base: "main", head: "change" })).changes.map(brief)).toEqual(["Checkout button | Text | Hi -> Hello"]);
});

test("the config file: names, functions and folders to leave out", async () => {
  const config = JSON.stringify({ functions: ["notify"], names: { "src/pay": "Checkout page" }, ignore: ["src/admin/**"] });
  const files = (word: string) => ({ "src/pay/Button.tsx": component(`<button onClick={() => notify("${word} it")}>${word}</button>`, "Button"), "src/admin/Card.tsx": component(`<p>${word}</p>`, "Card") });
  expect((await changes({ "copy-diff.config.json": config, ...files("Pay") }, files("Buy"))).sort()).toEqual(["Checkout page | Button | Pay -> Buy", "Checkout page | Message | Pay it -> Buy it"]);
});

test("the JSON output follows its schema", async () => {
  const dir = repo({ [file]: component("<div><p>Hi {name}</p><b>Old</b></div>"), "a.ts": 'export const a = () => "Please try later";\n', "b.vue": "<p/>" }, { [file]: component("<div><p>Hi {user}</p><i>Some new text</i></div>"), "a.ts": 'export const a = () => "Please try again";\n', "b.vue": "<b/>", "bad.tsx": "<" });
  const { stdout } = await cli(["--base", "main", "--format", "json"], dir);
  const report = JSON.parse(stdout) as Record<string, unknown[]>;
  const validate = new Ajv({ allowUnionTypes: true }).compile(JSON.parse(readText(path.join(ROOT, "schema/report.schema.json"))) as object);
  expect(validate(report), JSON.stringify(validate.errors)).toBe(true);
  for (const part of ["changes", "variables", "unsure", "notRead", "notKnown"]) expect(report[part], part).not.toHaveLength(0);
});

test("mistakes in the command", async () => {
  const dir = repo({ "a.txt": "a" });
  const cases: [string[], string][] = [[[], "Say what to compare with"], [["--base", "nothing"], 'Git does not know "nothing"'], [["--base", "main", "--format", "xml"], "Unknown format: xml"], [["--bse", "main"], "Unknown option '--bse'"]];
  for (const [args, message] of cases) {
    const { code, stderr } = await cli(args, dir);
    expect([code, stderr]).toEqual([2, expect.stringContaining(message)]);
    expect(stderr).not.toContain("    at ");
  }
});
