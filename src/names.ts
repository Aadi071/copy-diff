import path from "node:path/posix";
import picomatch from "picomatch";
import type { Config } from "./config.js";

/** `CheckoutButton` as "Checkout button". */
export function readable(name: string): string {
  const words = name
    .replace(/([a-z])(\d+[A-Z])/g, "$1 $2")
    .replace(/([a-z])([A-Z])|(\d)([A-Z][a-z])/g, "$1$3 $2$4")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((word) => (/^[A-Z\d]{2,}$/.test(word) ? word : word.toLowerCase()));
  const text = words.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Names that nearly every page has. The folder says more. */
const GENERIC = /^(Page|Index|Layout|App|Component|Default|Route|Screen|Root|Main|Content|Wrapper|Loading|Error|NotFound|Template)$/;
const NEXT = /^(page|layout|loading|error|not-found|template|default|global-error)$/;

/** Folders that only matter to the router: `(shop)`, `@modal`, `[id]`, `$id`. */
const said = (folder: string): boolean => !/^[([@$_:]/.test(folder);

/** The page that a file is, by the rules of Next.js. */
function pageOf(file: string): string | undefined {
  const { dir, name } = path.parse(file);
  const folders = dir.split("/");
  const start = folders.findLastIndex((folder) => folder === "app" || folder === "pages");
  if (start < 0) return undefined;
  const root = folders[start];
  if (root === "app" && !NEXT.test(name)) return undefined;
  const rest = [...folders.slice(start + 1), ...(root === "pages" && name !== "index" ? [name] : [])].filter(said);
  const what = root === "app" && name !== "page" ? readable(name).toLowerCase() : "page";
  return `${readable(rest.at(-1) ?? "home")} ${what}`;
}

/** Translation files that are not about one part of the product. */
const WHOLE = /^(translations?|messages|strings|default|index|main|common|app|[a-z]{2}([-_][A-Za-z]{2,4})?)$/;
/** Files that need their folder to say something: "Checkout schema". */
const VAGUE = /^(schemas?|types|utils?|helpers|constants|config|client|server|main|route|router|validation|actions|hooks|data)$/i;

/** The page or component that a text belongs to, for people who do not read code. `shared` is the common start of the keys. */
export function groupOf({ file, place, key }: { file: string; place: string; key?: string }, config: Pick<Config, "names">, shared: string[] = []): string {
  const chosen = Object.keys(config.names)
    .filter((folder) => file === folder || file.startsWith(`${folder}/`) || (/[*?{]/.test(folder) && picomatch.isMatch(file, folder, { dot: true })))
    .sort((a, b) => b.length - a.length)[0];
  if (chosen !== undefined) return config.names[chosen]!;
  const { dir, name } = path.parse(file);
  if (key !== undefined) {
    const parts = [...(WHOLE.test(name) ? [] : [name]), ...shared].map(readable).filter(Boolean);
    return parts.map((part, i) => (i ? part.charAt(0).toLowerCase() + part.slice(1) : part)).join(", ") || "Translations";
  }
  const component = place.split(".").at(-1)!;
  if (component && !GENERIC.test(component)) return readable(component);
  const page = pageOf(file);
  if (page) return page;
  const folder = path.basename(dir);
  if (/^index$/i.test(name) && folder) return readable(folder) || file;
  return readable(VAGUE.test(name) && said(folder) ? `${folder} ${name}` : name) || file;
}
