# Writing a plugin

A plugin reads wording from one more kind of file. It is a module whose default export is a plugin, or a list of them. Use it with `--plugin ./my-plugin.mjs`. It runs with the rights of the command, so only use plugins that you trust.

```ts
interface CopyReader {
  extensions: string[];
  read(source: string, path: string): {
    text: string;
    place: string;
    line: number;
    kind?: string;
    path?: string;
    key?: string;
    unsure?: boolean;
  }[];
}
```

**`extensions`** are the ends of the file names, with the dot: `[".vue"]`.

**`read`** gets the content of one file and its path from the repo root. It runs for the old and the new version, and returns every text that users see. `copy-diff` finds out what changed.

- `text` is one whole sentence or label. Write a value that is filled in later as `{name}`.
- `place` is the component, such as `CheckoutButton`. Leave it empty to use the name of the file.
- `line` starts at 1.
- `kind` is shown to the reader, such as "Button". Use words that somebody who does not code understands.
- `path` is the position in the file, such as `div>button`. It helps to pair an old text with its new one when all words are different.
- `key` is the key in a translation file. Texts with the same key always belong together.
- `unsure: true` lists a text without counting it.
- Throw when the file cannot be read. It is then listed as "Not read". Do not return half of the texts, because the others would look removed.

[`examples/vue-plugin.mjs`](../examples/vue-plugin.mjs) is a small, complete example.
