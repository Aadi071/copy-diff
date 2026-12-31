import picomatch from "picomatch";
import { SetupError } from "./types.js";

export const CONFIG_FILE = "copy-diff.config.json";

export interface Config {
  /** Globs of translation files. Without them, they are found by their names. */
  translations: string[];
  /** The language to show. Changes in others are only counted. */
  language: string;
  /** Functions that show their text to the user, next to the built-in ones. */
  functions: string[];
  /** Attributes and settings that hold wording, next to the built-in ones. */
  attributes: string[];
  /** Readable names for folders and files: `{ "src/pages/checkout": "Checkout page" }`. */
  names: Record<string, string>;
  /** Globs of files without JSX that hold wording too, such as a list of labels. */
  include: string[];
  /** Globs of files that are not read. */
  ignore: string[];
}

export function parseConfig(text: string | undefined): Config {
  const config: Config = { translations: [], language: "en", functions: [], attributes: [], names: {}, include: [], ignore: [] };
  if (text === undefined) return config;
  let given: Record<string, unknown>;
  try {
    given = JSON.parse(text.replace(/^\uFEFF/, "")) as typeof given;
  } catch (error) {
    throw new SetupError(`${CONFIG_FILE} is not valid JSON: ${(error as Error).message}`);
  }
  const bad = (problem: string): never => {
    throw new SetupError(`${CONFIG_FILE}: ${problem}`);
  };
  const filled = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
  if (typeof given !== "object" || given === null || Array.isArray(given)) return bad("it must be an object");
  for (const [key, value] of Object.entries(given)) {
    if (key === "$schema") continue;
    if (key === "translations" || key === "functions" || key === "attributes" || key === "include" || key === "ignore") {
      if (!Array.isArray(value) || !value.every(filled)) return bad(`"${key}" must be a list of texts`);
      config[key] = value;
    } else if (key === "language") {
      if (!filled(value)) return bad('"language" must be a language code, such as "en"');
      config.language = value;
    } else if (key === "names") {
      if (typeof value !== "object" || value === null || Array.isArray(value) || !Object.values(value).every(filled)) {
        return bad('"names" must be an object such as { "src/pages/checkout": "Checkout page" }');
      }
      config.names = Object.fromEntries(Object.entries(value as Config["names"]).map(([folder, name]) => [folder.replace(/^\.\/|\/+$/g, ""), name]));
    } else return bad(`unknown setting "${key}"`);
  }
  return config;
}

/** Code that no user reaches, or that a program wrote. */
const IGNORED = [
  "**/{node_modules,vendor,vendored,third_party,third-party,.yarn,.next,dist,build,out,coverage}/**",
  "**/{generated,__generated__}/**", "**/*.{generated,gen}.*", "**/*.{min.js,d.ts,d.mts,d.cts}",
  "**/{__tests__,__mocks__,__fixtures__,__stories__,e2e,cypress,playwright,.storybook,stories}/**", "**/stories.*", "**/{test,tests}/**", "**/*.{test,*-test,clienttest,servertest,spec,stories,story,e2e}.*",
];

export function ignorer(config: Config): (file: string) => boolean {
  const test = picomatch([...IGNORED, ...config.ignore], { dot: true, nocase: true });
  return (file) => test(file);
}
