# Contributing

Thank you for helping. Small pull requests are the easiest to review.

## Set up

```sh
npm ci
npm test
npm run typecheck
npm run build && node dist/cli.js --dir path/to/a/repo --base main --verbose
```

Tests and type checks build first, because the tests run the built code.

## Two rules

**The reader does not code.** The report shows words and plain names. Everything about the code goes in the folded part.

**Never hide a gap.** Code that looks like wording makes the list useless, and a missed text is worse when nobody knows. What is not certain goes to "Not sure", and what cannot be read is named.

## Where things are

| File | Job |
|---|---|
| `src/run.ts` | The steps of a check, in order |
| `src/readers/react.ts` | Wording in React code |
| `src/readers/translations.ts` | Translation files and their languages |
| `src/readers/words.ts` | What is wording, a key, or code |
| `src/pair.ts` | Which old text belongs to which new one |
| `src/names.ts` | Readable names for components and pages |
| `src/config.ts` | The config file, and the files that are always skipped |
| `src/git.ts` | All use of Git |
| `src/report.ts`, `src/github.ts` | Text, comment and job summary |

## Tests

`test/requirements.test.ts` has the promises of the tool, one by one, with real Git repos. `test/react.test.ts` and `test/unit.test.ts` have the details, and run in memory. `test/github.test.ts` has the comment, with a small server in place of GitHub. A bug fix needs a test that fails without it.

## Good first contributions

- A text that was missed, or code that was shown as wording
- A [plugin](docs/plugins.md) for another kind of file, such as Svelte, Astro or HTML
- A better readable name for a component or page
