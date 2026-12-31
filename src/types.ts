/** One piece of wording, as a reader found it. */
export interface Wording {
  /** What the user sees. A value that is filled in later is `{name}`, and `[a / b]` is one of several texts. */
  text: string;
  /** The component it belongs to, such as `CheckoutButton`. Empty when only the file is known. */
  place: string;
  line: number;
  /** The key in a translation file. */
  key?: string;
  /** What it is on the page, such as "Button". */
  kind?: string;
  /** The elements around it, to find the same position in the other version. */
  path?: string;
  /** Set when it is not certain that users see it. */
  unsure?: boolean;
}

/** Reads wording from one more kind of file. */
export interface CopyReader {
  /** With the dot: `[".vue"]`. */
  extensions: string[];
  /** Throw when the file cannot be read. It is then listed as "not read". */
  read(source: string, path: string): Wording[];
}

export interface Change {
  type: "changed" | "new" | "removed";
  /** Readable name of the page or component. */
  group: string;
  /** What it is, such as "Button". For a translation, its key. */
  label: string;
  before: string | null;
  after: string | null;
  /** Where the new text is, or the old one when it was removed. */
  file: string;
  line: number;
  key: string | null;
}

export interface Report {
  /** The commit that was compared with. */
  base: string;
  /** The commit that was checked, or "working folder". */
  head: string;
  changes: Change[];
  /** Same words, but another variable in them. Not counted as a change of wording. */
  variables: Change[];
  /** Changes in files that show nothing by themselves, such as code for the server. Users may see these texts or not. */
  unsure: Change[];
  /** Changed texts in languages other than the main one. */
  otherLanguages: { language: string; texts: number }[];
  /** How many changed files were read. */
  files: number;
  /** How many of them have wording in them, changed or not. */
  withWording: number;
  /** Files that should have been read, but could not. */
  notRead: { file: string; problem: string }[];
  /** Changed files of a kind that can hold wording, and that no reader knows. */
  notKnown: { extension: string; files: number }[];
  notes: string[];
}

/** A problem the user can fix. Shown without a stack trace. */
export class SetupError extends Error {}
