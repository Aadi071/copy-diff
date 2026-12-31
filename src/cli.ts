#!/usr/bin/env node
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { currentPullRequest, publish } from "./github.js";
import { FORMATS, markdown, text, type Format } from "./report.js";
import { check } from "./run.js";
import { SetupError, type CopyReader } from "./types.js";

const HELP = `Usage:
  copy-diff --base <ref> [options]

Lists the words that users will see change: the old text, the new one, and where
it is on the page. Reads React code and JSON translation files.

Options:
  -b, --base <ref>     branch, tag or commit to compare with, from where the branches
                       split. Not needed for a pull request in GitHub Actions
      --head <ref>     check this instead of the working folder
  -d, --dir <folder>   a folder in the repo. Default: the current one
  -p, --plugin <file>  read one more kind of file. Can be given several times
  -f, --format <name>  text (default), json, markdown, or github (job summary and comment)
      --exit-code      end with 1 when wording changed
      --verbose        also show files and lines, and texts where only a variable changed
  -h, --help           show this help
  -v, --version        show the version

Exit codes:
  0  finished, whether or not wording changed
  1  wording changed, with --exit-code
  2  the check could not finish

Files are only read, never changed or run.`;

async function load(file: string): Promise<CopyReader[]> {
  let given: unknown;
  try {
    given = ((await import(pathToFileURL(path.resolve(file)).href)) as { default?: unknown }).default;
  } catch (error) {
    throw new SetupError(`Could not load the plugin ${file}: ${(error as Error).message}`);
  }
  const plugins = [given].flat() as Partial<CopyReader>[];
  const right = plugins.every((one) => Array.isArray(one?.extensions) && one.extensions.every((extension) => /^\.\w/.test(extension)) && typeof one.read === "function");
  if (!right) throw new SetupError(`${file} is not a plugin. Its default export needs "extensions", such as [".vue"], and "read"`);
  return plugins as CopyReader[];
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      base: { type: "string", short: "b" },
      head: { type: "string" },
      dir: { type: "string", short: "d", default: process.cwd() },
      plugin: { type: "string", short: "p", multiple: true, default: [] },
      format: { type: "string", short: "f", default: "text" },
      "exit-code": { type: "boolean", default: false },
      verbose: { type: "boolean", default: false },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
  if (values.help) {
    console.log(HELP);
    return 0;
  }
  if (values.version) {
    const manifest = readFileSync(new URL("../package.json", import.meta.url), "utf8");
    console.log((JSON.parse(manifest) as { version: string }).version);
    return 0;
  }
  const format = values.format as Format;
  if (!FORMATS.includes(format)) throw new SetupError(`Unknown format: ${format}`);
  const pullRequest = format === "github" ? currentPullRequest() : undefined;
  try {
    const report = await check({
      dir: values.dir,
      plugins: (await Promise.all(values.plugin.map(load))).flat(),
      ...(values.base !== undefined && { base: values.base }),
      ...(values.head !== undefined && { head: values.head }),
      ...(pullRequest && { pullRequest }),
    });
    console.log(format === "json" ? JSON.stringify(report, null, 2) : format === "markdown" ? markdown(report) : text(report, values.verbose));
    if (format === "github") await publish(report, pullRequest);
    return values["exit-code"] && report.changes.length ? 1 : 0;
  } catch (error) {
    // An older comment would now be wrong, so it must say that this check failed.
    if (format === "github" && error instanceof SetupError) await publish(undefined, pullRequest);
    throw error;
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    const expected = error instanceof SetupError || String((error as { code?: string }).code).startsWith("ERR_PARSE_ARGS");
    console.error(`copy-diff: ${expected ? (error as Error).message : ((error as Error).stack ?? String(error))}`);
    process.exitCode = 2;
  },
);
