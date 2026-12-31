import { createHash } from "node:crypto";
import { likeness } from "./pair.js";
import type { Change, Report } from "./types.js";

export const FORMATS = ["text", "json", "markdown", "github"] as const;
export type Format = (typeof FORMATS)[number];

const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** Make characters visible that cannot be seen, or that change how the text around them is shown. Emoji need their joiners. */
const visible = (text: string): string => text.replace(/(?![\u200C\u200D\u{E0020}-\u{E007F}])[\p{C}\p{Zl}\p{Zp}]/gu, (char) => (char === "\t" ? " " : `\\u{${char.codePointAt(0)!.toString(16)}}`));

const languages = new Intl.DisplayNames("en", { type: "language" });
const headline = ({ changes }: Report): string => (changes.length ? count(changes.length, "wording change") : "No wording changes");
const inOthers = ({ otherLanguages }: Report): string => {
  const shown = otherLanguages.slice(0, 5).map(({ language, texts }) => `${texts.toLocaleString("en-US")} in ${languages.of(language)}`);
  const more = otherLanguages.length - shown.length;
  return otherLanguages.length ? `Texts that changed in other languages: ${shown.join(", ")}${more ? ` and ${count(more, "more language")}` : ""}.` : "";
};
const notKnown = ({ notKnown }: Report): string => (notKnown.length ? `Not checked, because copy-diff needs a plugin for them: ${notKnown.map(({ extension, files }) => count(files, `${extension} file`)).join(", ")}.` : "");
const maybe = (n: number): string => `Not sure: ${count(n, "text")} in files that show nothing by themselves. Users may see ${n === 1 ? "it" : "them"} or not`;
const sameWords = (n: number): string => `${count(n, "text")} with the same words and another variable`;

/** The name of a change. A key that is the text itself would say it twice. */
const label = ({ label, key }: Change): string => (key !== null && /\s/.test(key) ? "Text" : label);

function inGroups(changes: Change[]): [string, Change[]][] {
  const groups = new Map<string, Change[]>();
  for (const one of changes) groups.set(one.group, [...(groups.get(one.group) ?? []), one]);
  return [...groups];
}

const ONE_LINE = 100;

export function text(report: Report, verbose = false): string {
  const lines = [headline(report), ""];
  const show = (changes: Change[]): void => {
    for (const [group, items] of inGroups(changes)) {
      const width = Math.min(30, Math.max(...items.map((one) => visible(label(one)).length)));
      lines.push(visible(group));
      for (const one of items) {
        const [before, after] = [visible(one.before ?? "(new)"), visible(one.after ?? "(removed)")];
        const start = `  ${visible(label(one)).padEnd(width)}  `;
        const under = " ".repeat(start.length);
        if (one.type !== "changed") lines.push(`${start}${one.type === "new" ? `(new)  ${after}` : `(removed)  ${before}`}`);
        else if (before.length + after.length <= ONE_LINE) lines.push(`${start}${before}  →  ${after}`);
        else lines.push(`${start}Before: ${before}`, `${under}After:  ${after}`);
        if (verbose) lines.push(`${under}${visible(one.file)}:${one.line}`);
      }
      lines.push("");
    }
  };
  show(report.changes);
  if (verbose && report.variables.length) {
    lines.push(`Not counted: ${sameWords(report.variables.length)}`, "");
    show(report.variables);
  }
  if (verbose && report.unsure.length) {
    lines.push(maybe(report.unsure.length), "");
    show(report.unsure);
  }
  for (const { file, problem } of report.notRead) lines.push(`Not read: ${visible(file)}, ${visible(problem)}`);
  lines.push(...[notKnown(report), inOthers(report), !verbose && report.variables.length ? `Not counted: ${sameWords(report.variables.length)} (see --verbose).` : "", !verbose && report.unsure.length ? `${maybe(report.unsure.length)} (see --verbose).` : "", ...report.notes.map((note) => `Note: ${visible(note)}.`)].filter(Boolean));
  if (lines.at(-1)) lines.push("");
  return [...lines, `Read ${count(report.files, "changed file")}.`].join("\n");
}

/** Text from the repo is shown as it is. It cannot add links, mentions, pictures or markup. */
export function plain(value: string): string {
  return visible(value)
    .replace(/[\\`*_{}[\]()#+\-.!~|>^$=:@&<"']/g, (sign) => (sign === "&" ? "&amp;" : sign === "<" ? "&lt;" : /["']/.test(sign) ? sign : `\\${sign}`))
    // GitHub looks for names, addresses and numbers of issues after it has read the Markdown.
    .replace(/\\([@#:])(?=\S)|(?<=\bwww)\\\.|\b(GH)\\-(?=\d)/gi, (found) => `${found}&#8203;`);
}

/** Text in code marks. */
function code(value: string): string {
  const flat = visible(value).replaceAll("|", "\\|") || " ";
  const longest = Math.max(0, ...[...flat.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = "`".repeat(longest + 1);
  const space = longest ? " " : "";
  return `${fence}${space}${flat}${space}${fence}`;
}

const segmenter = new Intl.Segmenter("en", { granularity: "word" });

/** Both versions, with the words that differ in bold. */
function marked(before: string, after: string): [string, string] {
  const [a, b] = [before, after].map((text) => [...segmenter.segment(text)].map(({ segment }) => segment)) as [string[], string[]];
  const words = (list: string[]): string[] => list.filter((one) => /[\p{L}\p{N}]/u.test(one));
  if (a.length * b.length > 1_000_000 || likeness(words(a), words(b)) < 0.5) return [plain(before), plain(after)];
  const lengths = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) lengths[i]![j] = a[i] === b[j] ? lengths[i + 1]![j + 1]! + 1 : Math.max(lengths[i + 1]![j]!, lengths[i]![j + 1]!);
  const [left, right]: [boolean[], boolean[]] = [a.map(() => true), b.map(() => true)];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) left[i++] = right[j++] = false;
    else if (lengths[i + 1]![j]! >= lengths[i]![j + 1]!) i++;
    else j++;
  }
  const show = (parts: string[], differs: boolean[]): string => {
    // A space between two changed words is changed with them.
    const bold = parts.map((part, i) => (differs[i] && part.trim() !== "") || (part.trim() === "" && Boolean(differs[i - 1] && differs[i + 1])));
    let text = "";
    for (let i = 0; i < parts.length; ) {
      let end = i;
      while (end < parts.length && bold[end] === bold[i]) end++;
      const part = plain(parts.slice(i, end).join(""));
      text += bold[i] ? `<b>${part}</b>` : part;
      i = end;
    }
    return text;
  };
  return [show(a, left), show(b, right)];
}

const fold = (summary: string, lines: string[]): string[] => ["<details>", `<summary>${summary}</summary>`, "", ...lines, "", "</details>", ""];

function table(changes: Change[]): string[] {
  const rows = changes.map((one) => {
    const [before, after] = one.type === "changed" ? marked(one.before!, one.after!) : [one.before === null ? "<i>(new)</i>" : plain(one.before), one.after === null ? "<i>(removed)</i>" : plain(one.after)];
    const name = one.key !== null && label(one) === one.key ? code(one.key) : plain(label(one));
    return `| ${name} | ${before} | ${after} |`;
  });
  return ["| | Before | After |", "|---|---|---|", ...rows, ""];
}

export const APPROVED = "Wording approved";
export const AGAIN = "The box was ticked before. It is empty again, because the wording changed since then.";

export interface Box {
  ticked: boolean;
  /** It was ticked for other wording. */
  cleared: boolean;
}

export interface Look {
  /** How many changes are listed. */
  shown?: number;
  /** The most characters that fit. */
  limit?: number;
  /** Where the full list is. */
  full?: string;
  box?: Box;
}

/** The same for the same wording, wherever it is in the code. */
export const fingerprint = ({ changes }: Report): string => createHash("sha256").update(JSON.stringify(changes.map(({ before, after }) => JSON.stringify([before, after])).sort())).digest("hex").slice(0, 16);

/** The report for GitHub. It lists fewer changes when they do not all fit. */
export function markdown(report: Report, { shown = Infinity, limit = 1_000_000, full = "It is in the log of this job", box }: Look = {}): string {
  const { changes, variables, unsure, notRead, notes } = report;
  const listed = changes.slice(0, shown);
  const lines = [`### copy-diff: ${headline(report).replace(/^N/, "n")}`, ""];
  for (const [group, items] of inGroups(listed)) lines.push(`**${plain(group)}**`, "", ...table(items));
  if (listed.length < changes.length) lines.push(`**${count(changes.length - listed.length, "more change")}** ${changes.length - listed.length === 1 ? "is" : "are"} not shown here. ${full}.`, "");
  if (notRead.length) {
    lines.push(`**Could not read ${count(notRead.length, "file")}.** The wording in ${notRead.length === 1 ? "it" : "them"} may have changed too:`, "");
    lines.push(...notRead.slice(0, 20).map(({ file, problem }) => `- ${code(file)}: ${code(problem)}`), ...(notRead.length > 20 ? [`- and ${notRead.length - 20} more`] : []), "");
  }
  for (const line of [notKnown(report), inOthers(report)]) if (line) lines.push(plain(line), "");
  for (const note of notes) lines.push(`Note: ${plain(note)}.`, "");
  if (box && changes.length) {
    lines.push(`- [${box.ticked ? "x" : " "}] ${APPROVED}`, "");
    if (box.cleared) lines.push(AGAIN, "");
  }
  if (listed.length) lines.push(...fold("For developers: where these texts are in the code", listed.map((one) => `- ${plain(one.group)}, ${plain(label(one))}: ${code(`${one.file}:${one.line}`)}`)));
  if (unsure.length) {
    const some = unsure.slice(0, Math.min(shown, 20));
    const more = unsure.length > some.length ? [`And ${unsure.length - some.length} more.`, ""] : [];
    lines.push(...fold(maybe(unsure.length), [...inGroups(some).flatMap(([group, items]) => [`**${plain(group)}**`, "", ...table(items)]), ...more, "To count such a file, add it to `include` in `copy-diff.config.json`."]));
  }
  if (variables.length) lines.push(...fold(`Not counted: ${sameWords(variables.length)}`, variables.slice(0, 20).map((one) => `- ${code(`${one.file}:${one.line}`)}: ${plain(one.before!)} → ${plain(one.after!)}`)));
  lines.push(`<sub>Read ${count(report.files, "changed file")}. Compared with ${report.base.slice(0, 9)}.${box && changes.length ? " The box is a reminder. It does not stop anyone from merging." : ""}</sub>`);
  const body = lines.join("\n");
  if (body.length <= limit || !listed.length) return body.slice(0, limit);
  return markdown(report, { shown: Math.floor(listed.length / 2), limit, full, ...(box && { box }) });
}
