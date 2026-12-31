// Reads the template of Vue files. Needs "vue" in the project, which every Vue project has.
import { parse } from "vue/compiler-sfc";

const [ELEMENT, TEXT, INTERPOLATION, ATTRIBUTE] = [1, 2, 5, 6];
const INLINE = /^(a|b|code|em|i|small|span|strong)$/;
const KINDS = { a: "Link", button: "Button", h1: "Heading", h2: "Heading", h3: "Heading", label: "Label", li: "List item", option: "Option" };
const ATTRIBUTES = { alt: "Image description", "aria-label": "Screen reader text", label: "Label", placeholder: "Placeholder", title: "Tooltip" };

export default {
  extensions: [".vue"],
  read(source) {
    const { descriptor, errors } = parse(source);
    if (errors.length) throw new Error(errors[0].message);
    const found = [];
    const add = (text, line, kind, path) => {
      const flat = text.replace(/\s+/g, " ").trim();
      // A variable alone is not wording.
      if (/[\p{L}\p{N}]/u.test(flat.replace(/\{[^{}]*\}/g, ""))) found.push({ text: flat, place: "", line, kind, path });
    };
    /** Everything that is one sentence for the user, such as a text with a link in it. */
    const sentence = (node) => {
      if (node.type === TEXT) return node.content;
      if (node.type === INTERPOLATION) return `{${/([\w$]+)\W*$/.exec(node.content.loc.source)?.[1] ?? "…"}}`;
      return node.type === ELEMENT ? node.children.map(sentence).join("") : "";
    };
    const visit = (node, path) => {
      const here = [...path, node.tag];
      for (const one of node.props ?? []) {
        if (one.type === ATTRIBUTE && one.value && Object.hasOwn(ATTRIBUTES, one.name)) add(one.value.content, one.loc.start.line, ATTRIBUTES[one.name], `${here.join(">")}@${one.name}`);
      }
      const isMixed = node.children.some((one) => one.type === TEXT && one.content.trim());
      let [text, line] = ["", 0];
      const finish = () => {
        add(text, line, KINDS[node.tag] ?? "Text", here.join(">"));
        [text, line] = ["", 0];
      };
      for (const one of node.children) {
        if (one.type === TEXT || one.type === INTERPOLATION || (isMixed && one.type === ELEMENT && INLINE.test(one.tag))) {
          text += sentence(one);
          line ||= one.loc.start.line + (one.type === TEXT ? /^\s*/.exec(one.loc.source)[0].split("\n").length - 1 : 0);
        } else if (one.type === ELEMENT) {
          finish();
          visit(one, here);
        }
      }
      finish();
    };
    if (descriptor.template?.ast) visit({ ...descriptor.template.ast, tag: "template" }, []);
    return found;
  },
};
