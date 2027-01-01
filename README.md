# copy-diff

See which words change for your users in a pull request, without reading the code.

A pull request changes 14 files. Somewhere in it, "Pay now" became "Complete purchase". The writer, the translator or the support team should know, but they do not read code, and developers read past it. `copy-diff` lists only the words, before and after, in one comment.

```
$ npx @aadi071/copy-diff --base main

4 wording changes

Errors
  failed  Something went wrong  →  We could not take the payment

Checkout page
  Placeholder  Name  →  Full name
  Button       Pay now  →  Complete purchase
  Text         (new)  You will not be charged {total} today

Read 2 changed files.
```

It only reads files. It never runs your code, never changes a file, and uses no AI. It does not use the network, except to fetch a missing base commit and to write the comment in GitHub Actions.

## Use it

You need Node 22.12 or newer, and a Git repo.

```sh
npx @aadi071/copy-diff --base main
```

| Option | Meaning |
|---|---|
| `-b, --base` | Compare with the point where your branch left this branch, tag or commit |
| `--head` | Check this branch, tag or commit instead of the working folder |
| `-d, --dir` | A folder in the repo. Default: the current one |
| `-p, --plugin` | Read one more kind of file. See [Writing a plugin](docs/plugins.md) |
| `-f, --format` | `text`, `json`, `markdown`, or `github` (job summary and pull request comment) |
| `--exit-code` | Exit with 1 when wording changed |
| `--verbose` | Also list what is not counted, and why |

The exit code is 0 when the check finished, also when wording changed, because new wording is not a mistake. It is 2 when the check could not finish. JSON output follows [`schema/report.schema.json`](schema/report.schema.json).

### In GitHub Actions

```yaml
name: Wording
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  copy-diff:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npx @aadi071/copy-diff --format github
        env:
          GITHUB_TOKEN: ${{ github.token }}
```

The pull request gets one comment, which is kept up to date:

> ### copy-diff: 2 wording changes
>
> **Checkout page**
>
> | | Before | After |
> |---|---|---|
> | Button | Pay now | Complete purchase |
> | Text | *(new)* | You will not be charged {total} today |
>
> - [ ] Wording approved

- **The box** is for the person who checks the wording. When the wording changes later, it is empty again, and the comment says why. Other new commits leave it as it is. It does not block merging, and everybody who may edit the comment can tick it.
- **No comment** is made when a pull request has no file with wording in it.
- **Long lists** show 50 changes, with a link to all of them in the job summary.
- **Pull requests from forks** may not write comments, so for those the result is in the job summary only. Use the `pull_request` trigger; `pull_request_target` is refused.

## What it reads

| Files | What |
|---|---|
| React: `.jsx`, `.tsx`, `.js`, `.ts` | Text between tags, `placeholder`, `alt`, `title`, `label`, `aria-label` and similar, messages such as `toast("Saved")`, errors in Zod schemas, and default texts in translation calls such as ``t`Save` `` |
| Translations: JSON, JS and TS files in folders such as `locales`, `messages` or `i18n` | The texts of your main language, by key. Other languages are only counted |
| Anything else | With a [plugin](docs/plugins.md). There is an [example for Vue](examples/vue-plugin.mjs) |

A sentence stays one sentence. `Hello <b>{user.name}</b>, welcome` is shown as `Hello {name}, welcome`, and a text with a condition as `The shop is [open / closed]`.

## What it leaves out

- Text that only moved, to another place, component or file, or from the code into a translation file.
- Class names, addresses, ids, types, logs, tests and stories.
- A variable with another name in the same sentence. It is listed on its own, not counted.
- **Not sure**: texts in files that show nothing by themselves, such as an error message in a server file. They are counted, and `--verbose` or the folded part of the comment lists them. Add the files to `include` when users do see these texts.

A file that could not be read is always named, so that "No wording changes" does not say more than it knows.

## Config

It works without one. `copy-diff.config.json` at the top of the repo:

```json
{
  "language": "en",
  "translations": ["src/texts/*.json"],
  "names": { "src/features/pay": "Checkout page" },
  "functions": ["notify"],
  "attributes": ["footnote"],
  "include": ["src/server/errors.ts"],
  "ignore": ["src/admin/**"]
}
```

- `language`: your main language. Default: `en`.
- `translations`: translation files that are not found by themselves.
- `names`: names for people who do not know the code. Without them, `CheckoutButton` becomes "Checkout button".
- `functions`: your own functions that show their text to users.
- `attributes`: your own attributes with text for users.
- `include`: files that show no text by themselves, but whose texts users see.
- `ignore`: files to leave out.

## Limits

- It reads code, not the screen. Text from a CMS, a database or an image is not seen.
- A text that comes from another file is listed where it is written, not where it is shown.
- When many texts change at once, an old text can be paired with the wrong new one, or be shown as one removed and one new text.
- Text that does not look like text can be missed, such as one word that is handed on between functions.
- Files over 1 MB are not read. The report lists them.

## Contributing

Bug reports, ideas and plugins are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[MIT](LICENSE)
