import path from "node:path/posix";
import picomatch from "picomatch";
import { CONFIG_FILE, ignorer, parseConfig, type Config } from "./config.js";
import { changedFiles, commitOf, findRoot, listFiles, movedFiles, pullRequestBase, readFiles, splitPoint, type PullRequest } from "./git.js";
import { groupOf, readable } from "./names.js";
import { onlyVariables, pair, plain as samePlaceholders, type Item, type Pair, type Version } from "./pair.js";
import { readReact } from "./readers/react.js";
import { languageOf, readTranslations } from "./readers/translations.js";
import { tidy } from "./readers/words.js";
import { SetupError, type Change, type CopyReader, type Report } from "./types.js";

export interface Options {
  /** Any folder in the repo. */
  dir: string;
  /** Branch, tag or commit to compare with, from where the branches split. */
  base?: string;
  /** Branch, tag or commit to check. Default: the working folder, with uncommitted changes. */
  head?: string;
  pullRequest?: PullRequest;
  /** Readers for more kinds of files. */
  plugins?: CopyReader[];
}

const CODE = /\.([cm]?[jt]s|[jt]sx)$/i;
/** Files that can hold wording, and that need a plugin. */
const OTHER = /\.(vue|svelte|astro|html?|hbs|handlebars|ejs|pug|erb|haml|twig|liquid|njk|po|xlf|xliff|arb|ftl|strings|xcstrings|resx)$/i;
const SHOWN_AS_DATA = /\.(ya?ml|properties|toml)$/i;

export async function check({ dir, base, head, pullRequest, plugins = [] }: Options): Promise<Report> {
  const root = await findRoot(dir);
  const headCommit = head === undefined ? undefined : await commitOf(root, head);
  let baseCommit: string;
  if (base !== undefined) baseCommit = await splitPoint(root, await commitOf(root, base), headCommit ?? "HEAD");
  else if (pullRequest) baseCommit = await pullRequestBase(root, pullRequest);
  else throw new SetupError("Say what to compare with, for example --base main");

  const [entries, oldEntries, changed, renames] = await Promise.all([listFiles(root, headCommit), listFiles(root, baseCommit), changedFiles(root, baseCommit, headCommit), movedFiles(root, baseCommit, headCommit)]);
  let settings: string | undefined;
  await readFiles(root, entries.filter(({ file }) => file === CONFIG_FILE), (_, text) => (settings = text));
  const config = parseConfig(settings);
  const ignored = ignorer(config);
  const translations = findTranslations(entries.map(({ file }) => file), config);
  const report: Report = { base: baseCommit, head: headCommit ?? "working folder", changes: [], variables: [], unsure: [], otherLanguages: [], files: 0, withWording: 0, notRead: [], notKnown: [], notes: translations.notes };
  if (changed.has(CONFIG_FILE)) report.notes.push(`${CONFIG_FILE} changed too, so this list can differ from earlier ones`);

  const wanted = (file: string): boolean => changed.has(file) && !ignored(file) && (translations.isOne(file) || CODE.test(file) || plugins.some((plugin) => matches(plugin, file)));
  const unknown = new Map<string, number>();
  for (const file of changed) {
    if (wanted(file) || ignored(file) || !(OTHER.test(file) || (SHOWN_AS_DATA.test(file) && languageOf(file) !== undefined))) continue;
    unknown.set(path.extname(file), (unknown.get(path.extname(file)) ?? 0) + 1);
  }
  report.notKnown = [...unknown].map(([extension, files]) => ({ extension, files })).sort((a, b) => b.files - a.files);
  const included = config.include.length ? picomatch(config.include.map(withoutDot), { dot: true }) : undefined;
  const settingsOfReader = { ...config, ...(included && { shows: (file: string) => included(file) }) };
  const problems = new Map<string, string>();
  const load = async (list: typeof entries): Promise<Map<string, string>> => {
    const texts = new Map<string, string>();
    await readFiles(root, list.filter(({ file }) => wanted(file)), (file, text) => texts.set(file, text.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n")), (file) => problems.set(file, "Larger than 1 MB"));
    return texts;
  };
  const [texts, oldTexts] = [await load(entries), await load(oldEntries)];

  const read = (file: string, text: string | undefined, which: string): Item[] | undefined => {
    if (text === undefined) return [];
    try {
      const plugin = plugins.find((one) => matches(one, file));
      const found = plugin ? plugin.read(text, file) : translations.isOne(file) ? readTranslations(text, file) : readReact(text, file, settingsOfReader);
      return found.map((one, position) => ({ ...one, text: tidy(one.text), place: one.place ?? "", file, position })).filter((one) => one.text);
    } catch (error) {
      problems.set(file, `${which}${(error as Error).message.split("\n")[0]!}`);
      return undefined;
    }
  };

  const newName = new Map(renames.map((one) => [one.old, one.new]));
  const oldName = new Map(renames.map((one) => [one.new, one.old]));
  const versions: Version[] = [];
  const others = new Map<string, number>();
  const files = [...texts.keys(), ...[...oldTexts.keys()].filter((file) => !texts.has(file) && !texts.has(newName.get(file) ?? ""))].sort();
  for (const file of files) {
    const old = oldTexts.has(file) ? file : oldName.get(file) ?? file;
    const [after, before] = [read(file, texts.get(file), ""), problems.has(file) ? undefined : read(old, oldTexts.get(old), "The old version: ")];
    // Without one side, everything would look new or removed.
    if (!after || !before || problems.has(file) || problems.has(old)) continue;
    report.files++;
    if ([...after, ...before].some(({ unsure }) => !unsure)) report.withWording++;
    const language = translations.isOne(file) ? languageOf(file) : undefined;
    if (language !== undefined && !translations.isMain(file)) {
      const texts = pair([{ old: before, new: after }]).length;
      if (texts) others.set(language, (others.get(language) ?? 0) + texts);
    } else versions.push({ old: before, new: after });
  }
  report.notRead = [...problems].map(([file, problem]) => ({ file, problem })).sort((a, b) => (a.file < b.file ? -1 : 1));
  report.otherLanguages = [...others].map(([language, texts]) => ({ language, texts })).sort((a, b) => b.texts - a.texts);

  const pairs = withoutTwins(pair(versions));
  const shared = sharedKeys(pairs.map(({ before, after }) => (after ?? before)!));
  const unsure = new Set<Change>();
  const positions = new Map<Change, number>();
  const all = pairs.map(({ before, after }): Change => {
    const one = (after ?? before)!;
    const change: Change = {
      type: before && after ? "changed" : after ? "new" : "removed",
      group: groupOf(one, config, shared(one)),
      label: one.key === undefined ? one.kind || "Text" : isSentence(one.key) ? "Text" : one.key.split(".").slice(shared(one).length).join("."),
      before: before?.text ?? null,
      after: after?.text ?? null,
      file: one.file,
      line: one.line,
      key: one.key ?? null,
    };
    positions.set(change, one.position);
    if ([before, after].every((side) => !side || side.unsure)) unsure.add(change);
    return change;
  });
  nameApart(all, config);
  const sorted = all.sort((a, b) => (a.file === b.file ? a.line - b.line || positions.get(a)! - positions.get(b)! : a.file < b.file ? -1 : 1));
  const same = (one: Change): boolean => one.type === "changed" && onlyVariables(one.before!, one.after!);
  report.unsure = inGroups(sorted.filter((one) => unsure.has(one)));
  report.variables = sorted.filter((one) => !unsure.has(one) && same(one));
  report.changes = inGroups(sorted.filter((one) => !unsure.has(one) && !same(one)));
  return report;
}

/** Some projects use the text itself as the key: `t("Save changes")`. */
const isSentence = (key: string): boolean => /\s/.test(key);

/** With such keys, a change is in the code and in the translation file. It is listed once. */
function withoutTwins(pairs: Pair[]): Pair[] {
  const code = pairs.filter(({ before, after }) => (after ?? before)!.key === undefined);
  const [olds, news] = [new Set(code.map(({ before }) => before && samePlaceholders(before.text))), new Set(code.map(({ after }) => after && samePlaceholders(after.text)))];
  return pairs.filter(({ before, after }) => {
    if (![before, after].every((one) => !one || (one.key !== undefined && samePlaceholders(one.key) === samePlaceholders(one.text)))) return true;
    return !((!before || olds.has(samePlaceholders(before.text))) && (!after || news.has(samePlaceholders(after.text))));
  });
}

/** The first parts that all changed keys of a file have in common, below the top level: `workspace.surveys.edit`. */
function sharedKeys(items: Item[]): (item: Item) => string[] {
  const all = new Map<string, string[]>();
  const id = ({ file, key }: Item): string => `${file} ${key!.split(".")[0]}`;
  for (const item of items) {
    if (item.key === undefined || isSentence(item.key)) continue;
    const folders = item.key.split(".").slice(0, -1);
    const known = all.get(id(item));
    const end = known?.findIndex((part, i) => part !== folders[i]) ?? -1;
    all.set(id(item), known ? (end < 0 ? known : known.slice(0, end)) : folders);
  }
  return (item) => (item.key === undefined || isSentence(item.key) ? [] : all.get(id(item)) ?? []);
}

const matches = (plugin: CopyReader, file: string): boolean => plugin.extensions.some((extension) => file.toLowerCase().endsWith(extension.toLowerCase()));

/** Keep the order of the files, with all changes of one group together. */
function inGroups(changes: Change[]): Change[] {
  const groups = new Map<string, Change[]>();
  for (const one of changes) groups.set(one.group, [...(groups.get(one.group) ?? []), one]);
  return [...groups.values()].flat();
}

/** Two files with the same name get their folder with it: "Header (admin)". */
function nameApart(changes: Change[], config: Config): void {
  const given = new Set(Object.values(config.names));
  const files = new Map<string, Set<string>>();
  for (const { group, file } of changes) files.set(group, (files.get(group) ?? new Set()).add(file));
  for (const one of changes) {
    const same = [...files.get(one.group)!];
    if (same.length === 1 || given.has(one.group)) continue;
    const folders = path.dirname(one.file).split("/").reverse();
    const own = folders.find((folder) => /^[\w-]+$/.test(folder) && !same.some((file) => file !== one.file && path.dirname(file).split("/").includes(folder)));
    one.group = `${one.group} (${own ? readable(own).toLowerCase() : one.file})`;
  }
}

const withoutDot = (glob: string): string => glob.replace(/^\.\//, "");

interface Translations {
  notes: string[];
  isOne(file: string): boolean;
  /** Whether it is in the language to show. */
  isMain(file: string): boolean;
}

function findTranslations(files: string[], { translations, language }: Config): Translations {
  const listed = translations.length ? picomatch(translations.map(withoutDot), { dot: true }) : undefined;
  const found = (file: string): boolean => /\.json$/i.test(file) && languageOf(file) !== undefined;
  const isOne = (file: string): boolean => listed?.(file) || found(file);
  const base = (code: string | undefined): string | undefined => code?.toLowerCase().split("-")[0];
  const languages = new Map<string, number>();
  for (const file of files) if (found(file)) languages.set(languageOf(file)!, (languages.get(languageOf(file)!) ?? 0) + 1);
  // "en" also stands for "en-US", unless there is a plain "en" too.
  const exact = [...languages.keys()].find((code) => code.toLowerCase() === language.toLowerCase());
  const close = [...languages.keys()].filter((code) => base(code) === base(language)).sort();
  let main = exact ?? close.find((code) => code.toLowerCase() === "en-us") ?? close[0];
  const notes: string[] = [];
  if (!main && languages.size && !listed) {
    main = [...languages].sort((a, b) => b[1] - a[1])[0]![0];
    if (languages.size > 1) notes.push(`No translation files for "${language}". "${main}" is shown. Set "language" in ${CONFIG_FILE} to choose another one`);
  }
  // Files that were listed by hand are always shown.
  return { notes, isOne, isMain: (file) => (listed ? listed(file) : languageOf(file) === main) };
}
