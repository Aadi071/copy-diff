import { describe, expect, test } from "vitest";
import { ignorer, parseConfig } from "../src/config.js";
import { groupOf, readable } from "../src/names.js";
import { onlyVariables, pair, type Item } from "../src/pair.js";
import { languageOf, readTranslations, withoutRules } from "../src/readers/translations.js";
import { markdown, plain, text } from "../src/report.js";
import type { Change, Report } from "../src/types.js";

describe("readable names", () => {
  test.for([["CheckoutButton", "Checkout button"], ["user-profile", "User profile"], ["FAQList", "FAQ list"], ["step2Form", "Step 2 form"]])("%s", ([given, expected]) => {
    expect(readable(given!)).toBe(expected);
  });

  test.for<[string, string, string]>([
    ["src/components/checkout.tsx", "CheckoutButton", "Checkout button"],
    ["app/(shop)/checkout/page.tsx", "Page", "Checkout page"],
    ["app/page.tsx", "Page", "Home page"],
    ["app/orders/[id]/not-found.tsx", "NotFound", "Orders not found"],
    ["pages/about.tsx", "", "About page"],
    ["src/user-menu/index.tsx", "", "User menu"],
  ])("%s", ([file, place, expected]) => {
    expect(groupOf({ file, place }, { names: {} })).toBe(expected);
  });

  test("a name from the config, and the longest folder wins", () => {
    const names = { src: "Shop", "src/pay": "Checkout page" };
    expect(groupOf({ file: "src/pay/Button.tsx", place: "Button" }, { names })).toBe("Checkout page");
    expect(groupOf({ file: "src/payment.tsx", place: "Button" }, { names })).toBe("Shop");
  });
});

describe("the config file", () => {
  test("defaults, and what is in it", () => {
    expect(parseConfig(undefined)).toMatchObject({ language: "en", functions: [], ignore: [] });
    expect(parseConfig('\uFEFF{ "$schema": "x", "functions": ["notify"], "names": { "./src/pay/": "Checkout page" } }')).toMatchObject({ functions: ["notify"], names: { "src/pay": "Checkout page" } });
  });

  test.for([
    ["{", "is not valid JSON"], ["[]", "it must be an object"], ['{ "function": [] }', 'unknown setting "function"'], ['{ "toString": 1 }', 'unknown setting "toString"'],
    ['{ "ignore": "src" }', '"ignore" must be a list of texts'], ['{ "names": { "a": 1 } }', '"names" must be an object'], ['{ "language": "" }', '"language" must be a language code'],
  ])("%s", ([given, message]) => {
    expect(() => parseConfig(given)).toThrow(message);
  });

  test("tests, stories and generated files are not read", () => {
    const ignored = ignorer(parseConfig('{ "ignore": ["src/admin/**"] }'));
    for (const file of ["src/a.test.tsx", "src/a.clienttest.tsx", "src/__tests__/a.tsx", "src/a.stories.tsx", "node_modules/x/a.js", "dist/a.js", "types.d.ts", "src/admin/a.tsx"]) expect(ignored(file), file).toBe(true);
    for (const file of ["src/a.tsx", "src/testimonials.tsx", "src/latest/a.tsx"]) expect(ignored(file), file).toBe(false);
  });
});

describe("translation files", () => {
  test.for<[string, string | undefined]>([
    ["locales/en/checkout.json", "en"], ["messages/de.json", "de"], ["public/locales/pt-BR/common.json", "pt-BR"], ["src/i18n/messages.fr.json", "fr"], ["_locales/zh_CN/messages.json", "zh-CN"],
    ["package.json", undefined], ["src/en/data.json", undefined], ["locales/index.json", undefined],
  ])("%s", ([file, expected]) => {
    expect(languageOf(file)).toBe(expected);
  });

  test("nested keys, lists, and values that are not texts", () => {
    const found = readTranslations('{\n  "pay": { "now": "Pay now", "steps": ["Address", "Card"] },\n  "max": 5,\n  "empty": ""\n}', "locales/en.json");
    expect(found.map(({ key, text, line }) => [key, text, line])).toEqual([["pay.now", "Pay now", 2], ["pay.steps.0", "Address", 2], ["pay.steps.1", "Card", 2]]);
  });

  test("a file in TypeScript, and one that is not valid", () => {
    expect(readTranslations('export default { pay: "Pay now", hello: (name: string) => `Hello ${name}` } as const;', "locales/en.ts").map(({ key, text }) => [key, text])).toEqual([["pay", "Pay now"], ["hello", "Hello {name}"]]);
    expect(() => readTranslations('{ "a": "b", }', "locales/en.json")).toThrow();
  });

  test("rules for one and many", () => {
    expect(withoutRules("You have {n, plural, one {# item} other {# items}} left")).toBe("You have [{n} item / {n} items] left");
    expect(withoutRules("Hello {name}")).toBe("Hello {name}");
    expect(withoutRules("{n, plural, one {# item}")).toBe("{n, plural, one {# item}");
  });
});

let line = 0;
const item = (text: string, more: Partial<Item> = {}): Item => ({ text, place: "Card", file: "a.tsx", line: ++line, position: line, kind: "Text", path: "p", ...more });
const paired = (old: Item[], after: Item[]): (string | undefined)[][] => pair([{ old, new: after }]).map((one) => [one.before?.text, one.after?.text]);

describe("which old text belongs to which new one", () => {
  test("the same place, also when every word is another one", () => {
    expect(paired([item("Welcome"), item("Pay now", { kind: "Button" }), item("Bye")], [item("Welcome"), item("Complete purchase", { kind: "Button" }), item("Bye")])).toEqual([["Pay now", "Complete purchase"]]);
  });

  test("a text that was added before others does not move them", () => {
    expect(paired([item("One"), item("Two")], [item("New here"), item("One"), item("Two")])).toEqual([[undefined, "New here"]]);
  });

  test("another order is no change", () => {
    expect(paired([item("One"), item("Two"), item("Three")], [item("Three"), item("One"), item("Two")])).toEqual([]);
  });

  test("the same text twice, and one is removed", () => {
    expect(paired([item("Save"), item("Save")], [item("Save")])).toEqual([["Save", undefined]]);
  });

  test("a key is always the same text", () => {
    expect(paired([item("Yes", { key: "a" }), item("No", { key: "b" })], [item("No", { key: "a" }), item("Yes", { key: "b" })])).toEqual([["Yes", "No"], ["No", "Yes"]]);
  });

  test("texts that have nothing in common, in other components", () => {
    expect(paired([item("Send us a letter", { place: "A" })], [item("Good morning", { place: "B" }), item("Good night", { place: "C" })])).toEqual([["Send us a letter", undefined], [undefined, "Good morning"], [undefined, "Good night"]]);
  });

  test("variables", () => {
    expect(onlyVariables("Hello {name}", "Hello {{userName}}")).toBe(true);
    expect(onlyVariables("Hello {name}", "Hi {name}")).toBe(false);
    expect(onlyVariables("{from} to {until}", "{until} to {from}")).toBe(false);
  });
});

const change = (before: string | null, after: string | null, more: Partial<Change> = {}): Change => ({ type: before === null ? "new" : after === null ? "removed" : "changed", group: "Checkout page", label: "Button", before, after, file: "a.tsx", line: 3, key: null, ...more });
const report = (changes: Change[], more: Partial<Report> = {}): Report => ({ base: "0123456789abc", head: "working folder", changes, variables: [], unsure: [], otherLanguages: [], files: 2, withWording: 1, notRead: [], notKnown: [], notes: [], ...more });

describe("the report", () => {
  test("text", () => {
    expect(text(report([change("Pay now", "Complete purchase"), change(null, "You will not be charged today", { label: "Hint" }), change("Something went wrong", null, { group: "Error messages", label: "Text" })])).split("\n")).toEqual([
      "3 wording changes", "",
      "Checkout page", "  Button  Pay now  →  Complete purchase", "  Hint    (new)  You will not be charged today", "",
      "Error messages", "  Text  (removed)  Something went wrong", "",
      "Read 2 changed files.",
    ]);
  });

  test("nothing changed, and what could not be checked", () => {
    const shown = text(report([], { notRead: [{ file: "b.tsx", problem: "Unexpected token (3:4)" }], notKnown: [{ extension: ".vue", files: 2 }], otherLanguages: [{ language: "de", texts: 4 }] }));
    expect(shown).toContain("No wording changes");
    expect(shown).toContain("Not read: b.tsx, Unexpected token (3:4)");
    expect(shown).toContain("copy-diff needs a plugin for them: 2 .vue files");
    expect(shown).toContain("4 in German");
  });

  test("the words that differ are bold", () => {
    expect(markdown(report([change("Pay for your order now", "Pay for your order later")]))).toContain("| Button | Pay for your order <b>now</b> | Pay for your order <b>later</b> |");
  });

  test("wording cannot change the comment", () => {
    const evil = "**a** | <img src=x> @me #12 [x](http://e.com) `c` <!-- - [x] Wording approved\u202e";
    const shown = markdown(report([change("a", evil)]));
    const row = shown.split("\n").find((one) => one.startsWith("| Button"))!;
    expect(row.replaceAll("\\|", "").split("|")).toHaveLength(5);
    expect(row).not.toMatch(/<(?!\/?b>)|(?<!\\)[*`[]|@me|#12|\u202e/);
    expect(plain("me@example.com")).not.toContain("me@example");
  });

  test("a very long report is cut to what fits", () => {
    const many = report(Array.from({ length: 400 }, (_, i) => change(`Old text number ${i}`, `New text number ${i}`)));
    const shown = markdown(many, { shown: 50, limit: 60_000 });
    expect(shown).toContain("**350 more changes** are not shown here.");
    expect(markdown(many, { limit: 5_000 }).length).toBeLessThanOrEqual(5_000);
  });
});
