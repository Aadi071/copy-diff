import type { Wording } from "./types.js";

export interface Item extends Wording {
  file: string;
  /** Its place among the texts of the file. */
  position: number;
}

/** Both versions of one file. Paths differ when it was renamed. */
export interface Version {
  old: Item[];
  new: Item[];
}

export interface Pair {
  before?: Item;
  after?: Item;
}

const PLACEHOLDER = /\$?\{\{?\s*[\w.$…[\]-]+\s*\}?\}|%\{\w+\}|%(\d+\$)?[sdif@](?!\w)/g;
const TAG = /<(\w[\w.-]*)(?:\s[^<>]*)?>([^<>]*)<\/\1>|<\w[\w.-]*(?:\s[^<>]*)?\/>/g;

/** The words alone. `Hello {name}`, `Hello {{name}}` and `<b>Hello</b> {name}` are the same to the user. */
export function plain(text: string): string {
  let [last, now] = ["", text];
  while (now !== last) [last, now] = [now, now.replace(TAG, "$2")];
  return now.replace(PLACEHOLDER, (found) => `{${/[\w$…]+(?=[\s}\]]*$)/.exec(found)?.[0] ?? ""}}`).replace(/\s+/g, " ").trim();
}
const variables = (text: string): string[] => plain(text).match(/\{[^{}]*\}/g) ?? [];
const withoutNames = (text: string): string => plain(text).replace(/\{[^{}\s]*\}/g, "{}");

/** Whether only the names of variables differ. The same names in another order are a real change. */
export function onlyVariables(before: string, after: string): boolean {
  return withoutNames(before) === withoutNames(after) && variables(before).sort().join() !== variables(after).sort().join();
}

const segmenter = new Intl.Segmenter("en", { granularity: "word" });
const wordsOf = (text: string): string[] => [...segmenter.segment(plain(text).replace(/\{[^{}\s]*\}/g, " "))].filter(({ isWordLike }) => isWordLike).map(({ segment }) => segment.toLowerCase());

/** How many of the words two texts share, from 0 to 1. */
export function likeness(a: string[], b: string[]): number {
  const longest = Math.max(a.length, b.length);
  if (!longest) return 0;
  const left = new Map<string, number>();
  for (const word of a) left.set(word, (left.get(word) ?? 0) + 1);
  let shared = 0;
  for (const word of b) {
    const count = left.get(word) ?? 0;
    if (count) shared++, left.set(word, count - 1);
  }
  return shared / longest;
}

const HALF = 0.5;
/** Comparing every text with every other one takes long in a very large change. */
const MOST = 2_000_000;

/** Find out what changed, without what only moved. */
export function pair(files: Version[]): Pair[] {
  const pairs: Pair[] = [];
  const oldLeft = new Set<Item>();
  const newLeft = new Set<Item>();
  const match = (before: Item, after: Item): void => {
    oldLeft.delete(before);
    newLeft.delete(after);
    if (plain(before.text) !== plain(after.text)) pairs.push({ before, after });
  };
  const alike = (olds: Item[], news: Item[], enough = 1): void => {
    if (olds.length * news.length > MOST) return;
    const words = new Map([...olds, ...news].map((item) => [item, wordsOf(item.text)]));
    const candidates: { before: Item; after: Item; score: number }[] = [];
    for (const before of olds) {
      for (const after of news) {
        const [a, b] = [words.get(before)!, words.get(after)!];
        const score = likeness(a, b);
        if (score >= HALF && score * Math.max(a.length, b.length) >= enough) candidates.push({ before, after, score: score + (before.kind === after.kind ? 0.01 : 0) + (before.path === after.path ? 0.01 : 0) });
      }
    }
    for (const { before, after } of candidates.sort((a, b) => b.score - a.score)) if (oldLeft.has(before) && newLeft.has(after)) match(before, after);
  };
  const left = (items: Item[], set: Set<Item>): Item[] => items.filter((item) => set.has(item));

  // 1. The same key in a translation file is a sure pair.
  for (const file of files) {
    for (const item of file.old) oldLeft.add(item);
    for (const item of file.new) newLeft.add(item);
    const keys = new Map(file.old.flatMap((item) => (item.key === undefined ? [] : [[item.key, item]])));
    for (const item of file.new) {
      const before = item.key === undefined ? undefined : keys.get(item.key);
      if (before && oldLeft.has(before)) match(before, item);
    }
  }

  // 2. Texts that stay in order inside a component show where the others belong.
  const components = matchComponents(files);
  const gaps = components.map(({ old, new: after }) => {
    const found = between(old, after);
    for (const [a, b] of found.same) match(a, b);
    return found.gaps;
  });

  // 3. Text that only moved, first as it is, then with other names of variables.
  for (const form of [plain, withoutNames]) {
    const waiting = new Map<string, Item[]>();
    for (const item of oldLeft) waiting.set(form(item.text), [...(waiting.get(form(item.text)) ?? []), item]);
    for (const item of [...newLeft]) {
      const same = waiting.get(form(item.text));
      if (!same?.length) continue;
      const closest = Math.max(0, same.findIndex((one) => one.file === item.file && one.place === item.place));
      match(same.splice(closest, 1)[0]!, item);
    }
  }

  // 4. The same place between two texts that did not change.
  for (const [i, { old, new: after }] of components.entries()) {
    for (const gap of gaps[i]!) {
      alike(left(gap.old, oldLeft), left(gap.new, newLeft));
      for (const same of [(item: Item) => `${item.path} ${item.kind}`, (item: Item) => item.kind ?? ""]) {
        const [olds, news] = [group(left(gap.old, oldLeft), same), group(left(gap.new, newLeft), same)];
        for (const [name, items] of olds) {
          const others = news.get(name);
          // With another number of texts, it is not clear which one belongs to which.
          if (others?.length === items.length) items.forEach((item, j) => match(item, others[j]!));
        }
      }
    }
    alike(left(old, oldLeft), left(after, newLeft));
  }

  // 5. The most similar text in the same file, and then anywhere. One shared word is not enough there.
  for (const file of files) alike(left(file.old, oldLeft), left(file.new, newLeft), 2);
  alike([...oldLeft], [...newLeft], 3);

  for (const before of oldLeft) pairs.push({ before });
  for (const after of newLeft) pairs.push({ after });
  return pairs;
}

function group(items: Item[], name: (item: Item) => string): Map<string, Item[]> {
  const groups = new Map<string, Item[]>();
  for (const item of items) groups.set(name(item), [...(groups.get(name(item)) ?? []), item]);
  return groups;
}

/** The components in both versions. A component can get another name, or move to another file. */
function matchComponents(files: Version[]): Version[] {
  const found: Version[] = [];
  const [gone, added]: [Item[][], Item[][]] = [[], []];
  for (const file of files) {
    const [olds, news] = [file.old, file.new].map((items) => group(items.filter(({ key }) => key === undefined), ({ place }) => place)) as [Map<string, Item[]>, Map<string, Item[]>];
    const [without, extra] = [[...olds].filter(([place]) => !news.has(place)), [...news].filter(([place]) => !olds.has(place))];
    for (const [place, items] of olds) if (news.has(place)) found.push({ old: items, new: news.get(place)! });
    if (without.length === 1 && extra.length === 1) found.push({ old: without[0]![1], new: extra[0]![1] });
    else gone.push(...without.map(([, items]) => items)), added.push(...extra.map(([, items]) => items));
  }
  const [olds, news] = [group(gone.flat(), ({ place }) => place), group(added.flat(), ({ place }) => place)];
  for (const [place, items] of olds) {
    const others = news.get(place);
    const one = (list: Item[] | undefined): boolean => new Set(list?.map(({ file }) => file)).size === 1;
    if (place && one(items) && one(others)) found.push({ old: items, new: others! });
  }
  return found;
}

/** Texts that are the same and in the same order, and what is between them. */
function between(old: Item[], after: Item[]): { same: [Item, Item][]; gaps: Version[] } {
  const [a, b] = [old.map(({ text }) => plain(text)), after.map(({ text }) => plain(text))];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const same: [Item, Item][] = [];
  for (let i = 0; i < start; i++) same.push([old[i]!, after[i]!]);
  for (let i = 1; i <= end; i++) same.push([old[a.length - i]!, after[b.length - i]!]);
  const [n, m] = [a.length - start - end, b.length - start - end];
  if (n * m > MOST) return { same, gaps: [{ old: old.slice(start, start + n), new: after.slice(start, start + m) }] };
  // The longest list of equal texts, from the end to the start.
  const lengths = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lengths[i]![j] = a[start + i] === b[start + j] ? lengths[i + 1]![j + 1]! + 1 : Math.max(lengths[i + 1]![j]!, lengths[i]![j + 1]!);
  const gaps: Version[] = [];
  let gap: Version = { old: [], new: [] };
  for (let i = 0, j = 0; i < n || j < m; ) {
    if (i < n && j < m && a[start + i] === b[start + j]) {
      same.push([old[start + i++]!, after[start + j++]!]);
      gaps.push(gap);
      gap = { old: [], new: [] };
    } else if (j >= m || (i < n && lengths[i + 1]![j]! >= lengths[i]![j + 1]!)) gap.old.push(old[start + i++]!);
    else gap.new.push(after[start + j++]!);
  }
  return { same, gaps: [...gaps, gap].filter((one) => one.old.length || one.new.length) };
}
