import { parseExpression } from "@babel/parser";
import type { Wording } from "../types.js";
import { Reader } from "./react.js";
import { bare, children, isFunction, isNode, nameOf, parseCode, type Node } from "./syntax.js";
import { hasWords, tidy } from "./words.js";

const FOLDER = /^(_?locales?|i18n|langs?|languages?|translations?|messages|intl|l10n|strings|nls)$/i;
const LANGUAGE = /^[a-z]{2}([-_]([A-Z]{2}|[a-z]{2}|[A-Z][a-z]{3}|\d{3}))?$/;
const known = new Intl.DisplayNames("en", { type: "language", fallback: "none" });

/** The language of a translation file, such as "en" for `locales/en/checkout.json`. */
export function languageOf(file: string): string | undefined {
  const parts = file.replace(/\.\w+$/, "").split("/");
  const start = parts.findIndex((part) => FOLDER.test(part));
  if (start < 0) return undefined;
  // `messages.en.json` and `en.common.json` name the language in the file name.
  const names = [...parts.slice(start + 1, -1), ...parts.at(-1)!.split(".")];
  return names.find((name) => LANGUAGE.test(name) && known.of(name.replace("_", "-")) !== undefined)?.replace("_", "-");
}

/** The end of the part in braces that starts at `start`. */
function closing(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return i;
  }
  return -1;
}

/** `{n, plural, one {# item} other {# items}}` as `[{n} item / {n} items]`, like the same choice in code. */
export function withoutRules(text: string): string {
  const start = /\{\s*([\w.]+)\s*,\s*(?:plural|select|selectordinal)\s*,/.exec(text);
  if (!start) return text;
  const end = closing(text, start.index);
  const options: string[] = [];
  for (let at = start.index + start[0].length; at < end; ) {
    const open = text.indexOf("{", at);
    const close = open < 0 || open >= end ? -1 : closing(text, open);
    if (close < 0) break;
    options.push(withoutRules(text.slice(open + 1, close).replaceAll("#", `{${start[1]}}`)));
    at = close + 1;
  }
  // Something else that only looks like a rule is shown as it is.
  if (end < 0 || !options.length) return text;
  return `${text.slice(0, start.index)}[${[...new Set(options)].join(" / ")}]${withoutRules(text.slice(end + 1))}`;
}

/** Read every text in a translation file. */
export function readTranslations(source: string, path: string): Wording[] {
  const found: Wording[] = [];
  const add = (text: string, key: string, node: Node): void => {
    if (hasWords(text)) found.push({ text: tidy(withoutRules(text)), place: "", line: node.loc.start.line, key });
  };
  const json = /\.json$/i.test(path);
  let program: Node;
  if (json) {
    // The parser takes more than JSON, and the app would not.
    JSON.parse(source);
    program = parseExpression(source) as unknown as Node;
  } else program = parseCode(path, source);
  const reader = json ? undefined : new Reader(program, { functions: [], attributes: [] });

  const collect = (given: Node, key: string): void => {
    const node = bare(given);
    if (node.type === "StringLiteral") return add(node.value as string, key, node);
    if (node.type === "ArrayExpression") return (node.elements as (Node | null)[]).forEach((one, i) => one && collect(one, `${key}.${i}`));
    if (node.type !== "ObjectExpression") {
      if (reader && (isFunction(node) || /^(TemplateLiteral|BinaryExpression|ConditionalExpression|TaggedTemplateExpression)$/.test(node.type))) add(reader.textOf(node), key, node);
      return;
    }
    const properties = (node.properties as Node[]).filter((one) => one.type === "ObjectProperty" || one.type === "ObjectMethod");
    // Files of browser extensions and of FormatJS keep notes for the translator next to the text.
    const text = key && properties.find((one) => nameOf(one.key) === (/(^|\/)_locales\//.test(path) ? "message" : "defaultMessage") && isNode(one.value));
    if (text) return collect(text.value as Node, key);
    for (const one of properties) {
      const name = nameOf(one.key);
      if (name !== undefined) collect(one.type === "ObjectMethod" ? one : (one.value as Node), key ? `${key}.${name}` : name);
    }
  };
  const search = (node: Node): void => {
    if (bare(node).type === "ObjectExpression") collect(node, "");
    else for (const one of children(node)) search(one);
  };
  search(program);
  return found;
}
