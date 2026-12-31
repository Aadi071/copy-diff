import type { Wording } from "../types.js";
import { bare, children, dotted, isCall, isFunction, isJsx, isMember, isNode, nameOf, parseCode, propertyOf, type Node } from "./syntax.js";
import { hasWords, isCode, isHidden, isKey, isSentence, kindOfAttribute, kindOfElement, tidy } from "./words.js";
import { readable } from "../names.js";

export interface Settings {
  /** More functions that show their text to the user. */
  functions: string[];
  /** More attributes that hold wording. */
  attributes: string[];
  /** Whether a file without JSX holds wording too. */
  shows?: (path: string) => boolean;
}

/** A part of a text, in the order in which the user sees it. */
type Piece =
  | { is: "text"; text: string; line: number; origin: number; order: number; /** A number alone is not wording: `index + 1`. */ number?: true }
  /** Filled in when the app runs. */
  | { is: "value"; name: string }
  /** One of several texts. */
  | { is: "choice"; options: Piece[][] }
  /** Something that is not part of the sentence around it. */
  | { is: "gap" };

interface Context {
  component: string;
  /** Names of the elements around, from the outside to the inside. */
  elements: string[];
}

/** A name in the code, and what it can stand for. */
interface Binding {
  from: number;
  to: number;
  /** Missing when it cannot be known. */
  values?: Node[];
  /** From `useState`: the setter can also get values that nobody sees. */
  state?: boolean;
}

const UNKNOWN = "…";
const value = (name: string): Piece => ({ is: "value", name });

const SILENT = /^(style|script|noscript|Script|Style)$/;
const INLINE = /^(a|abbr|b|bdi|bdo|cite|code|del|dfn|em|i|ins|kbd|mark|q|s|small|span|strong|sub|sup|time|u|var|wbr|Text|Span|Strong|Bold|Em|Italic|Code|Kbd|Mark|Highlight|Anchor|\w*Link)$/;
/** Everything in these is one sentence. */
const SENTENCE = /^(p|h[1-6]|a|span|strong|em|b|i|small|Trans)$/;
/** Has its own text, also in the middle of a sentence. */
const OWN = /(^button|^select|^textarea|Button|Btn|Tooltip|Popover|Dialog|Modal|Select|Menu)$/;

const TRANSLATES = /^(t|\$t|_|__|gettext|translate|formatMessage|msg|trans)$/;
const DEFAULT_TEXT = /^(defaultMessage|defaultValue|defaults|other)$/;
/** Places for styles, which look like wording to a program. */
const STYLES = /class(name)?(es|s)?$|^(style|styles|sx|css|variants|compoundVariants)$/i;
const STYLERS = /^(cva|tv|cn|cx|clsx|classnames|classNames|twMerge|twJoin|css|keyframes|createStyles|makeStyles)$/;
/** Settings of a message: `toast.promise(save, { loading, success, error })`. */
const IN_MESSAGE = /^(loading|success|error|content|header|body|detail|summary|okText|cancelText|confirm|cancel)$/;

/** Notes for developers, and numbers for the marketing team. */
const QUIET = /^(console|logger|log|Sentry|posthog|analytics|mixpanel|amplitude|gtag|invariant|assert|tracer)(\.|$)|(^|\.)(track|capture|captureException|captureMessage|captureEvent|logEvent|trackEvent)$/;

const SCHEMA = /^(z|zod|yup|Yup)$/;
const NOT_A_MESSAGE = /^(describe|meta|literal|default|prefault|catch|brand|enum|nativeEnum|object|record|discriminatedUnion|startsWith|endsWith|includes|label|ref|when|oneOf|custom)$/;
const SCHEMA_MESSAGE = /^(message|error|required_error|invalid_type_error)$/;

/** A line break in JSX text is not a space at the start or the end of an element. These are the rules of React. */
function cleanJsx(text: string): string {
  const lines = text.split(/\r\n|\n|\r/);
  const parts = lines.map((line, i) => {
    let part = line.replaceAll("\t", " ");
    if (i > 0) part = part.replace(/^ +/, "");
    if (i < lines.length - 1) part = part.replace(/ +$/, "");
    return part;
  });
  return parts.filter(Boolean).join(" ") || "";
}

const texts = (pieces: Piece[]): boolean => pieces.some((piece) => (piece.is === "text" ? !piece.number && hasWords(piece.text) : piece.is === "choice" && piece.options.some(texts)));
const hasGap = (pieces: Piece[]): boolean => pieces.some((piece) => piece.is === "gap" || (piece.is === "choice" && piece.options.some(hasGap)));
const names = (pieces: Piece[]): string[] => pieces.flatMap((piece) => (piece.is === "value" && piece.name !== UNKNOWN ? [piece.name] : piece.is === "choice" ? piece.options.flatMap(names) : []));

function firstText(pieces: Piece[]): Extract<Piece, { is: "text" }> | undefined {
  for (const piece of pieces) {
    if (piece.is === "text" && texts([piece])) return piece;
    const inner = piece.is === "choice" ? piece.options.map(firstText).find(Boolean) : undefined;
    if (inner) return inner;
  }
  return undefined;
}

function show(pieces: Piece[]): string {
  return pieces
    .map((piece) => {
      if (piece.is === "text") return piece.text;
      if (piece.is === "value") return `{${piece.name}}`;
      if (piece.is === "gap") return " ";
      if (!texts([piece])) return `{${names([piece])[0] ?? UNKNOWN}}`;
      const options = [...new Set(piece.options.map((option) => tidy(show(option))).filter((option) => option && option !== `{${UNKNOWN}}`))];
      // A space inside an option belongs to the sentence.
      const [before, after] = [/^\s/, /\s$/].map((edge) => (piece.options.some((option) => edge.test(show(option))) ? " " : ""));
      return `${before}[${options.join(" / ")}]${after}`;
    })
    .join("");
}

/** An unknown part at the edge is mostly an icon. */
const withoutEdges = (text: string): string => tidy(text).replace(/^(\{…\}\s*)+|(\s*\{…\})+$/g, "");

/** Read the wording in React code. */
export function readReact(source: string, path: string, settings: Settings): Wording[] {
  const program = parseCode(path, source);
  return new Reader(program, settings, settings.shows?.(path)).read();
}

export class Reader {
  private readonly found: (Wording & { order: number })[] = [];
  private readonly told = new Set<string>();
  private readonly done = new Set<Node>();
  private readonly bindings = new Map<string, Binding[]>();
  private readonly following = new Set<Node>();
  private readonly functions: Set<string>;
  private readonly attributes: Set<string>;
  /** Whether the file shows something. Texts in other files can be for programs too. */
  private shows: boolean;
  /** Texts without a known place. They only count when nothing else shows them. */
  private readonly later: { node: Node; context: Context; kind: string; name: string }[] = [];
  private readonly used = new Set<number>();

  constructor(private readonly program: Node, settings: Settings, shows = false) {
    this.functions = new Set(["toast", ...settings.functions]);
    this.attributes = new Set(settings.attributes);
    this.shows = shows;
    const setters: { name: string; binding: Binding }[] = [];
    const calls: { name: string; argument: Node; at: number }[] = [];
    this.collect(program, { from: 0, to: Infinity }, setters, calls);
    for (const { name, argument, at } of calls) {
      const setter = setters.filter((one) => one.name === name && one.binding.from <= at && at < one.binding.to).at(-1);
      setter?.binding.values?.push(argument);
    }
  }

  read(): Wording[] {
    this.visit(this.program, { component: "", elements: [] });
    for (const { node, context, kind, name } of this.later) {
      const pieces = this.pieces(node, context, false);
      if (!origins(pieces).some((origin) => this.used.has(origin))) this.say(pieces, context, kind, name, isSentence, !this.shows);
    }
    return this.found.sort((a, b) => a.order - b.order).map(({ order, ...one }) => one);
  }

  /** The text of a value, such as a template or a function that returns a text. */
  textOf(node: Node): string {
    const inner = isFunction(node) ? returned(node).flatMap((one) => this.pieces(one, { component: "", elements: [] }, true)) : this.pieces(node, { component: "", elements: [] }, true);
    return texts(inner) ? tidy(show(inner)) : "";
  }

  // --- names

  private collect(node: Node, scope: { from: number; to: number }, setters: { name: string; binding: Binding }[], calls: { name: string; argument: Node; at: number }[]): void {
    const add = (name: string, values: Node[] | undefined, state = false): Binding => {
      const known = this.bindings.get(name) ?? [];
      const same = known.find((one) => one.from === scope.from && one.to === scope.to);
      // Two names in different blocks of one function: it is not clear which one is meant.
      if (same) return Object.assign(same, { values: undefined });
      const binding: Binding = { ...scope, ...(values && { values }), ...(state && { state }) };
      this.bindings.set(name, [...known, binding]);
      return binding;
    };
    const unknown = (pattern: unknown): void => {
      if (!isNode(pattern)) return;
      if (pattern.type === "Identifier") add(pattern.name as string, undefined);
      else if (pattern.type === "ObjectProperty") unknown(pattern.value);
      else if (pattern.type === "AssignmentPattern") unknown(pattern.left);
      else for (const one of children(pattern)) unknown(one);
    };
    if (node.type === "JSXElement" || node.type === "JSXFragment") this.shows = true;
    if (node.type === "VariableDeclarator") {
      const [id, init] = [node.id as Node, isNode(node.init) ? bare(node.init) : undefined];
      if (id.type === "Identifier") add(id.name as string, init ? [init] : []);
      else if (id.type === "ArrayPattern" && isCall(init) && /^use(State|SafeState)$/.test(dotted(init).at(-1)!)) {
        const [state, setter] = id.elements as (Node | null)[];
        const binding = state && nameOf(state) ? add(nameOf(state)!, init.arguments.slice(0, 1), true) : undefined;
        if (binding && setter && nameOf(setter)) setters.push({ name: nameOf(setter)!, binding });
      } else unknown(id);
    } else if (/^Import\w*Specifier$/.test(node.type)) unknown(node.local);
    else if (node.type === "AssignmentExpression" && (node.left as Node).type === "Identifier") {
      const known = this.binding((node.left as Node).name as string, node.start);
      if (known && !known.state) node.operator === "=" ? known.values?.push(node.right as Node) : (known.values = undefined);
    } else if (isCall(node) && node.callee.type === "Identifier" && /^set[A-Z]/.test(node.callee.name as string) && node.arguments.length === 1) {
      calls.push({ name: node.callee.name as string, argument: node.arguments[0]!, at: node.start });
    }
    if (isFunction(node)) {
      if (node.type === "FunctionDeclaration" && isNode(node.id)) add(node.id.name as string, [node]);
      scope = { from: node.start, to: node.end };
      for (const one of node.params as Node[]) unknown(one);
    }
    for (const one of children(node)) this.collect(one, scope, setters, calls);
  }

  private binding(name: string, at: number): Binding | undefined {
    // Inner functions come later, so the last one that fits is the closest.
    return this.bindings.get(name)?.filter(({ from, to }) => from <= at && at < to).reduce<Binding | undefined>((best, one) => (!best || one.to - one.from <= best.to - best.from ? one : best), undefined);
  }

  /** What a name in the same file can stand for. */
  private follow(node: Node, context: Context, sentence: boolean): Piece[] | undefined {
    const binding = this.binding(node.name as string, node.start);
    if (!binding?.values?.length || this.following.has(node) || this.following.size > 8) return undefined;
    this.following.add(node);
    try {
      const options = binding.values.filter((one) => !isFunction(one) && one.type !== "ObjectExpression").map((one) => this.pieces(one, context, sentence));
      if (!options.some(texts)) return undefined;
      if (binding.state && !options.some((one) => /^\s*\p{Lu}|\S\s\S/u.test(show(one)))) return undefined;
      return moved(options.length === 1 ? options[0]! : [{ is: "choice", options }], node.start);
    } finally {
      this.following.delete(node);
    }
  }

  /** The object that a name stands for: `const LABELS = { open: "Open" }`. */
  private objectOf(node: Node): Node | undefined {
    const at = bare(node);
    if (at.type === "ObjectExpression") return at;
    const values = at.type === "Identifier" ? this.binding(at.name as string, at.start)?.values : undefined;
    const only = values?.length === 1 ? bare(values[0]!) : undefined;
    return only?.type === "ObjectExpression" ? only : undefined;
  }

  // --- the parts of a text

  /** `sentence` says that the value is in the middle of a text, so that inline elements are part of it. */
  private pieces(given: Node, context: Context, sentence: boolean): Piece[] {
    const node = bare(given);
    const again = (one: unknown): Piece[] => (isNode(one) ? this.pieces(one, context, sentence) : []);
    const text = (written: string, above = 0): Piece => ({ is: "text", text: written, line: node.loc.start.line + above, origin: node.start, order: node.start });
    switch (node.type) {
      case "StringLiteral":
        return [text(node.value as string)];
      case "NumericLiteral":
        return [{ ...text(String(node.value)), number: true } as Piece];
      case "TemplateLiteral": {
        const [quasis, inner] = [node.quasis as Node[], node.expressions as Node[]];
        return quasis.flatMap((quasi, i) => [text((quasi.value as { cooked: string | null }).cooked ?? ""), ...again(inner[i])]);
      }
      case "TaggedTemplateExpression":
        return TRANSLATES.test(dotted(node.tag as Node).at(-1)!) ? again(node.quasi) : [];
      case "NullLiteral":
      case "BooleanLiteral":
      case "RegExpLiteral":
      case "JSXEmptyExpression":
        return [];
      case "JSXText":
        // It starts right after the tag, often on the line before the first word.
        return [text(cleanJsx(node.value as string), /^\s*/.exec(node.value as string)![0].split("\n").length - 1)];
      case "JSXFragment":
        return this.inside(node, context, sentence);
      case "JSXElement":
        return this.inner(node, context, sentence);
      case "ConditionalExpression":
        this.visit(node.test as Node, context);
        return [{ is: "choice", options: [again(node.consequent), again(node.alternate)] }];
      case "LogicalExpression":
        if (node.operator !== "&&") return [{ is: "choice", options: [again(node.left), again(node.right)] }];
        this.visit(node.left as Node, context);
        return [{ is: "choice", options: [again(node.right), []] }];
      case "BinaryExpression": {
        if (node.operator !== "+") return /^[=!<>]|^in/.test(node.operator as string) ? [] : [value(valueName(node))];
        const both = [...again(node.left), ...again(node.right)];
        return texts(both) || both.some(({ is }) => is === "gap") ? both : [value(valueName(node))];
      }
      case "ArrayExpression":
        return (node.elements as (Node | null)[]).flatMap((one) => [...again(one), { is: "gap" } as Piece]);
      case "ObjectExpression": {
        // <Trans>Hello {{name}}</Trans>
        const only = (node.properties as Node[]).length === 1 ? nameOf((node.properties as Node[])[0]!.key) : undefined;
        if (only && sentence) return [value(only)];
        break;
      }
      case "Identifier":
        if (node.name === "undefined") return [];
        return this.follow(node, context, sentence) ?? [value(/^(children|\w*[iI]con)$/.test(node.name as string) ? UNKNOWN : (node.name as string))];
      case "MemberExpression":
      case "OptionalMemberExpression":
        return this.member(node as Node & { object: Node }, context, sentence) ?? [value(valueName(node))];
      case "CallExpression":
      case "OptionalCallExpression":
        return this.call(node as Node & { callee: Node; arguments: Node[] }, context, sentence);
      case "UnaryExpression":
        return node.operator === "-" || node.operator === "+" ? [value(valueName(node.argument as Node))] : [];
    }
    this.visit(node, context);
    return [{ is: "gap" }];
  }

  private member(node: Node & { object: Node }, context: Context, sentence: boolean): Piece[] | undefined {
    // msg`Save changes`.id
    if (isMarked(bare(node.object))) return this.pieces(node.object, context, sentence);
    const object = this.objectOf(node.object);
    if (!object || this.following.has(node)) return undefined;
    const name = propertyOf(node);
    const values = (object.properties as Node[]).filter((one) => one.type === "ObjectProperty" && (name === undefined || nameOf(one.key) === name)).map((one) => one.value as Node);
    this.following.add(node);
    const options = values.filter((one) => /Literal$|^ConditionalExpression$/.test(bare(one).type)).map((one) => this.pieces(one, context, sentence));
    this.following.delete(node);
    if (!options.some(texts)) return undefined;
    return moved(options.length === 1 ? options[0]! : [{ is: "choice", options }], node.start);
  }

  private call(node: Node & { callee: Node; arguments: Node[] }, context: Context, sentence: boolean): Piece[] {
    const path = dotted(node.callee);
    const name = path.at(-1)!;
    if (TRANSLATES.test(name)) {
      const translated = this.translated(node, context, sentence);
      return translated ?? [value(UNKNOWN)];
    }
    const list = node.arguments.filter(isFunction);
    if (/^(map|flatMap)$/.test(name) && list.length) {
      const items = list.flatMap(returned).flatMap((one) => this.pieces(one, context, false));
      this.visit(node, context);
      // Every item stands alone.
      if (texts(items) && !hasGap(items)) this.say(items, context);
      return [{ is: "gap" }];
    }
    this.visit(node, context);
    // A function in the same file that picks a text.
    if (node.callee.type === "Identifier") {
      const [only, ...more] = this.binding(name, node.start)?.values ?? [];
      const target = only && !more.length ? bare(only) : undefined;
      if (isFunction(target) && !this.following.has(target)) {
        this.following.add(target);
        const options = returned(target).filter((one) => !isJsx(bare(one))).map((one) => this.pieces(one, context, sentence));
        this.following.delete(target);
        if (options.some(texts)) return moved(options.length === 1 ? options[0]! : [{ is: "choice", options }], node.start);
      }
    } else if (isMember(node.callee) && /^(Literal|TemplateLiteral|StringLiteral|ArrayExpression)$/.test(bare(node.callee.object).type)) {
      const inner = this.pieces(node.callee.object, context, sentence).map((one): Piece => (one.is === "gap" ? { is: "text", text: " ", line: 0, origin: 0, order: 0 } : one));
      if (texts(inner)) return inner;
    }
    return [value(valueName(node))];
  }

  /** The text in `t("Save changes")`, `t("save", "Save changes")` or ``_(msg`Save changes`)``. A key alone is not wording. */
  private translated(node: Node & { arguments: Node[] }, context: Context, sentence: boolean): Piece[] | undefined {
    const [first, second] = node.arguments.map(bare);
    for (const one of [first, second]) {
      if (one?.type !== "ObjectExpression") continue;
      const text = (one.properties as Node[]).find((item) => item.type === "ObjectProperty" && (DEFAULT_TEXT.test(nameOf(item.key) ?? "") || (one === first && nameOf(item.key) === "message")));
      if (text) return this.pieces(text.value as Node, context, sentence);
    }
    if (first && isMarked(first)) return this.pieces(first, context, sentence);
    if (second && /^(StringLiteral|TemplateLiteral)$/.test(second.type)) return this.pieces(second, context, sentence);
    if (first?.type === "StringLiteral" && (/\S\s\S/.test(first.value as string) || (/^\p{Lu}\p{Ll}+[.!?…]?$/u.test(first.value as string)))) return this.pieces(first, context, sentence);
    if (first?.type === "TemplateLiteral" && (first.quasis as Node[]).some((one) => /\S\s\S/.test((one.value as { raw: string }).raw))) return this.pieces(first, context, sentence);
    if (first?.type === "ConditionalExpression") {
      const options = [first.consequent, first.alternate].map((one) => this.translated({ ...node, arguments: [one as Node] }, context, sentence) ?? []);
      if (options.some(texts)) return [{ is: "choice", options }];
    }
    return undefined;
  }

  // --- elements

  /** The content of an element. */
  private inside(element: Node, context: Context, sentence: boolean): Piece[] {
    const parts = element.children as Node[];
    const mixed = sentence || parts.some((part) => (part.type === "JSXText" ? hasWords(cleanJsx(part.value as string)) : part.type === "JSXExpressionContainer" && isText(bare(part))));
    return parts.flatMap((part) => this.pieces(part, context, mixed));
  }

  /** An element in the content of another one. */
  private inner(node: Node, context: Context, sentence: boolean): Piece[] {
    const name = elementName(node);
    if (name === "br") return [sentence ? { is: "text", text: " ", line: 0, origin: node.start, order: node.start } : { is: "gap" }];
    if (SILENT.test(name)) return [];
    const parts = node.children as Node[];
    const empty = !parts.some((part) => part.type !== "JSXText" || cleanJsx(part.value as string));
    if (sentence && empty) {
      this.element(node, context);
      return [value(UNKNOWN)];
    }
    if (!sentence || !this.inSentence(node, context)) {
      this.element(node, context);
      return [{ is: "gap" }];
    }
    this.done.add(node);
    const within = { ...context, elements: [...context.elements, name] };
    this.settings(node, within);
    return this.inside(node, within, true);
  }

  /** Whether an element is a part of the sentence around it, like a link. */
  private inSentence(node: Node, { elements }: Context): boolean {
    const name = elementName(node);
    if (OWN.test(name)) return false;
    if (!INLINE.test(name) && !SENTENCE.test(elements.findLast((one) => !/Fragment$/.test(one)) ?? "")) return false;
    return (node.children as Node[]).every((part) => part.type !== "JSXElement" || elementName(part) === "br" || !(part.children as Node[]).length || (INLINE.test(elementName(part)) && this.inSentence(part, { component: "", elements: [name] })));
  }

  private element(node: Node, context: Context): void {
    if (this.done.has(node)) return;
    this.done.add(node);
    if (node.type === "JSXFragment") return this.say(this.inside(node, context, false), context);
    const name = elementName(node);
    if (SILENT.test(name)) return;
    const within = { ...context, elements: [...context.elements, name] };
    this.settings(node, within);
    this.say(this.inside(node, within, false), within);
  }

  /** The attributes of an element. */
  private settings(node: Node, context: Context): void {
    const element = elementName(node);
    const attributes = (node.openingElement as Node).attributes as Node[];
    const plain = (name: string): string | undefined => {
      const given = attributes.find((one) => one.type === "JSXAttribute" && nameOf(one.name) === name)?.value;
      return isNode(given) && given.type === "StringLiteral" ? (given.value as string) : undefined;
    };
    for (const attribute of attributes) {
      if (attribute.type !== "JSXAttribute") {
        this.visit(attribute, context);
        continue;
      }
      const name = nameOf(attribute.name)!;
      if (!isNode(attribute.value) || STYLES.test(name)) continue;
      if (element === "meta") {
        if (name === "content" && /^((og|twitter):)?(title|description)$|^(og:site_name|application-name)$|:alt$/.test(plain("name") ?? plain("property") ?? "")) this.say(this.pieces(attribute.value, context, false), context, "Search and sharing text", name);
        continue;
      }
      const kind =
        name === "value" && element === "input" && /^(submit|button|reset)$/.test(plain("type") ?? "") ? "Button"
        : name === "children" || DEFAULT_TEXT.test(name) && /^(Trans|FormattedMessage|\w*Message)$/.test(element) ? kindOfElement(context.elements.slice(0, name === "children" ? undefined : -1))
        : kindOfAttribute(name, element, this.attributes);
      if (kind) this.setting(attribute.value, context, kind, name, element);
      else {
        this.perhaps(attribute.value, context, name);
        this.visit(attribute.value, context);
      }
    }
  }

  /** A named value: an attribute, or a setting in an object. */
  private setting(node: Node, context: Context, kind: string, name: string, element?: string): void {
    const html = element !== undefined && /^[a-z]/.test(element);
    const pieces = this.pieces(node, context, false);
    const allowed = (text: string): boolean => isSentence(text) || (html || name.toLowerCase().endsWith("placeholder") ? !isKey(text) : !isCode(text));
    this.say(pieces, context, kind, name, allowed);
  }

  /** Remember a text that is not in a known place: `meta="No extra cost"` or `return "Good morning"`. */
  private perhaps(given: unknown, context: Context, name = ""): void {
    if (!isNode(given) || (name && isHidden(name))) return;
    const node = bare(given);
    if (/^(StringLiteral|TemplateLiteral|ConditionalExpression|LogicalExpression|BinaryExpression)$/.test(node.type)) this.later.push({ node, context, kind: name ? readable(name) : "Text", name });
  }

  // --- everything else

  private visit(node: Node, context: Context): void {
    if (isJsx(node)) return this.element(node, context);
    // Types, and names that only look like texts.
    if (/^(TS(?!AsExpression|SatisfiesExpression|NonNullExpression|TypeAssertion|ExportAssignment)|Import|TypeAlias|InterfaceDeclaration|Declare|OpaqueType|Enum)/.test(node.type)) return;
    let within = context;
    if (node.type === "VariableDeclarator") {
      const name = nameOf(node.id);
      this.perhaps(node.init, context, name && isHidden(name) ? name : "");
      const init = isNode(node.init) ? bare(node.init) : undefined;
      if (name && /^[A-Z]/.test(name) && /[a-z]/.test(name) && init && (isFunction(init) || init.type === "ClassExpression" || (isCall(init) && init.arguments.some((one) => isFunction(bare(one)) || isCall(bare(one)))))) within = { component: name, elements: [] };
    } else if (/^(Function|Class)(Declaration|Expression)$/.test(node.type) && isNode(node.id) && /^[A-Z]/.test(node.id.name as string)) {
      within = { component: node.id.name as string, elements: [] };
    } else if (node.type === "ObjectProperty") {
      const name = node.computed ? undefined : nameOf(node.key);
      if (name !== undefined && STYLES.test(name)) return;
      if (name === "defaultMessage") return this.setting(node.value as Node, context, kindOfElement(context.elements), name);
      const kind = name === undefined ? undefined : kindOfAttribute(name, undefined, this.attributes);
      if (kind && this.shows) return this.setting(node.value as Node, context, kind, name!);
      this.perhaps(node.value, context, name);
    } else if (node.type === "ReturnStatement") {
      this.perhaps(node.argument, context);
    } else if (node.type === "ArrowFunctionExpression") {
      this.perhaps(node.body, context);
    } else if (node.type === "ArrayExpression") {
      for (const one of node.elements as unknown[]) this.perhaps(one, context);
    } else if (node.type === "TaggedTemplateExpression") {
      if (TRANSLATES.test(dotted(node.tag as Node).at(-1)!)) return this.say(this.pieces(node, context, false), context);
    } else if (node.type === "AssignmentExpression" && dotted(node.left as Node).slice(-2).join(".") === "document.title") {
      return this.say(this.pieces(node.right as Node, context, false), context, "Page title");
    } else if (node.type === "NewExpression" && this.functions.has(nameOf(node.callee) ?? "")) {
      return this.message(node as Node & { callee: Node; arguments: Node[] }, context);
    } else if (isCall(node)) {
      if (this.done.has(node)) return;
      this.done.add(node);
      const path = dotted(node.callee);
      if (QUIET.test(path.join("."))) return;
      if (STYLERS.test(path[0]!) || STYLERS.test(path.at(-1)!) || path.join(".") === "StyleSheet.create") return;
      if (TRANSLATES.test(path.at(-1)!)) {
        const translated = this.translated(node, context, false);
        if (translated) this.say(translated, context);
      } else if (this.functions.has(path[0]!) || this.functions.has(path.at(-1)!) || this.functions.has(path.join(".")) || /^(window\.)?(alert|confirm|prompt)$/.test(path.join("."))) {
        return this.message(node, context);
      } else if (path.length > 1 && SCHEMA.test(path[0]!) && !NOT_A_MESSAGE.test(path.at(-1)!)) this.schema(node, context);
    }
    for (const one of children(node)) this.visit(one, within);
  }

  /** `toast.error("Could not save")` */
  private message(node: Node & { callee: Node; arguments: Node[] }, context: Context): void {
    this.visit(node.callee, context);
    for (const argument of node.arguments.map(bare)) {
      if (argument.type !== "ObjectExpression") {
        if (isFunction(argument)) this.visit(argument, context);
        // A word such as "error" next to a text says what sort of message it is.
        else this.say(this.pieces(argument, context, false), context, "Message", "()", (text) => node.arguments.length === 1 || (!/^[a-z][\w-]*$/.test(text) && !isCode(text)));
        continue;
      }
      for (const one of argument.properties as Node[]) {
        const name = one.type === "ObjectProperty" ? nameOf(one.key) : undefined;
        if (name === undefined || !(IN_MESSAGE.test(name) || kindOfAttribute(name, undefined, this.attributes))) this.visit(one, context);
        else if (isFunction(one.value)) {
          for (const result of returned(one.value)) this.say(this.pieces(result, context, false), context, "Message", name, (text) => !isCode(text));
          this.visit(one.value, context);
        } else this.setting(one.value as Node, context, "Message", name);
      }
    }
  }

  /** `z.string().min(1, "Enter your name")` */
  private schema(node: Node & { arguments: Node[] }, context: Context): void {
    for (const argument of node.arguments.map(bare)) {
      if (/^(StringLiteral|TemplateLiteral)$/.test(argument.type)) this.say(this.pieces(argument, context, false), context, "Error message", "()", (text) => /\S\s\S/.test(text) || /^\p{Lu}\p{Ll}+[.!]?$/u.test(text));
      else if (argument.type === "ObjectExpression") {
        for (const one of argument.properties as Node[]) if (one.type === "ObjectProperty" && SCHEMA_MESSAGE.test(nameOf(one.key) ?? "")) this.setting(one.value as Node, context, "Error message", nameOf(one.key)!);
      }
    }
  }

  // --- results

  /** Add texts to the list. Parts that belong together become one text. */
  private say(pieces: Piece[], context: Context, kind = kindOfElement(context.elements), attribute = "", allowed: (text: string) => boolean = () => true, unsure = false): void {
    const run: Piece[] = [];
    const finish = (): void => {
      const part = run.splice(0);
      if (!texts(part)) return;
      const solid = part.filter((piece) => piece.is !== "text" || piece.text.trim());
      if (solid.length === 1 && solid[0]!.is === "choice") {
        for (const option of solid[0]!.options) this.say(option, context, kind, attribute, allowed, unsure);
        return;
      }
      const text = withoutEdges(show(part));
      const { line, origin, order } = firstText(part)!;
      if (!allowed(text) || this.told.has(`${origin} ${text}`)) return;
      this.told.add(`${origin} ${text}`);
      for (const one of origins(part)) this.used.add(one);
      this.found.push({ text, kind, place: context.component, line, path: `${context.elements.join(">")}${attribute && `@${attribute}`}`, order, ...(unsure && { unsure }) });
    };
    for (const piece of pieces) {
      if (piece.is === "gap") finish();
      else if (piece.is === "choice" && hasGap([piece])) {
        finish();
        for (const option of piece.options) this.say(option, context, kind, attribute, allowed, unsure);
      } else run.push(piece);
    }
    finish();
  }
}

/** A text that is marked for translation: t`Save changes`. */
const isMarked = (node: Node | undefined): boolean => node?.type === "TaggedTemplateExpression" && TRANSLATES.test(dotted(node.tag as Node).at(-1)!);

/** Where the parts of a text are written. */
const origins = (pieces: Piece[]): number[] => pieces.flatMap((piece) => (piece.is === "text" && texts([piece]) ? [piece.origin] : piece.is === "choice" ? piece.options.flatMap(origins) : []));

const elementName = (node: Node): string => (isNode(node.openingElement) ? nameOf(node.openingElement.name) ?? "" : "Fragment");

const isText = (node: Node): boolean =>
  (node.type === "StringLiteral" && hasWords(node.value as string)) || (node.type === "TemplateLiteral" && (node.quasis as Node[]).some((one) => hasWords((one.value as { raw: string }).raw)));

/** Everything a function can return. */
function returned(node: Node): Node[] {
  const body = node.body as Node;
  if (body.type !== "BlockStatement") return [body];
  const found: Node[] = [];
  const search = (one: Node): void => {
    if (isFunction(one) || /^Class/.test(one.type)) return;
    if (one.type === "ReturnStatement") isNode(one.argument) && found.push(one.argument);
    else for (const inner of children(one)) search(inner);
  };
  search(body);
  return found;
}

/** A text that is written elsewhere, at the place where the user sees it. */
const moved = (pieces: Piece[], order: number): Piece[] =>
  pieces.map((piece) => (piece.is === "text" ? { ...piece, order } : piece.is === "choice" ? { ...piece, options: piece.options.map((option) => moved(option, order)) } : piece));

/** A short name for something that is filled in later. */
function valueName(given: Node): string {
  const node = bare(given);
  if (node.type === "Identifier") return node.name as string;
  if (isMember(node)) {
    const name = propertyOf(node);
    return name === undefined || name === "length" || /^\d+$/.test(name) ? valueName(node.object) : name;
  }
  if (isCall(node)) {
    const [first] = node.arguments;
    const method = isMember(node.callee) ? propertyOf(node.callee) ?? "" : "";
    if (isMember(node.callee) && (/^(to[A-Z]|format|trim|slice|replace|join|pad|substring)/.test(method) || !first)) return valueName(node.callee.object);
    return first ? valueName(first) : UNKNOWN;
  }
  if (node.type === "BinaryExpression") return [node.left, node.right].map((one) => valueName(one as Node)).find((name) => name !== UNKNOWN) ?? UNKNOWN;
  return UNKNOWN;
}
