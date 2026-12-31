import { parse, type ParserPlugin } from "@babel/parser";

export type Node = { type: string; start: number; end: number; loc: { start: { line: number } } } & Record<string, unknown>;

/** Read JavaScript or TypeScript as a tree. Nothing is run. */
export function parseCode(path: string, text: string): Node {
  const typed = /\.[cm]?ts$/.test(path);
  const plugins: ParserPlugin[] = ["decorators-legacy", ...((typed ? ["typescript"] : /\.tsx$/.test(path) ? ["typescript", "jsx"] : ["flow", "jsx"]) as ParserPlugin[])];
  const file = parse(text, {
    sourceType: "unambiguous",
    plugins,
    errorRecovery: true,
    allowReturnOutsideFunction: true,
    allowAwaitOutsideFunction: true,
    allowSuperOutsideMethod: true,
    allowUndeclaredExports: true,
  });
  // The parser goes on after an error. That is fine for a name that is used twice, but not for a wrong closing tag.
  const broken = file.errors?.find(({ reasonCode }) => !/Redeclaration|Duplicate|Undeclared|Strict|Reserved|Modifier|Decorator|Abstract|Optional|Accessor|Declare|Overload|Await|Super|Private|Invalid(Escape|Decimal)|Octal/.test(reasonCode));
  if (broken) throw broken;
  return file.program as unknown as Node;
}

export const isNode = (value: unknown): value is Node => typeof (value as Node | null)?.type === "string";

/** Parts of a node that are not code, or only types. */
const OTHER = new Set(["loc", "extra", "errors", "leadingComments", "innerComments", "trailingComments", "typeAnnotation", "typeParameters", "typeArguments", "returnType", "superTypeParameters", "implements"]);

/** The parts of a piece of code that can hold wording. Types are left out. */
export function children(node: Node): Node[] {
  const found: Node[] = [];
  for (const key in node) {
    const value = node[key];
    if (typeof value !== "object" || value === null || OTHER.has(key)) continue;
    if (!Array.isArray(value)) isNode(value) && found.push(value);
    else for (const one of value) if (isNode(one)) found.push(one);
  }
  return found;
}

/** A plain name, also when it is written as a text: `a`, `"a"` or `<a`. */
export function nameOf(node: unknown): string | undefined {
  if (!isNode(node)) return undefined;
  if (node.type === "Identifier" || node.type === "JSXIdentifier") return node.name as string;
  if (node.type === "StringLiteral" || node.type === "NumericLiteral") return String(node.value);
  if (node.type === "JSXNamespacedName") return `${nameOf(node.namespace)}:${nameOf(node.name)}`;
  if (node.type === "JSXMemberExpression") return `${nameOf(node.object)}.${nameOf(node.property)}`;
  return undefined;
}

export const isMember = (node: unknown): node is Node & { object: Node; property: Node } => isNode(node) && /^(Optional)?MemberExpression$/.test(node.type);
export const isCall = (node: unknown): node is Node & { callee: Node; arguments: Node[] } => isNode(node) && /^(Optional)?CallExpression$/.test(node.type);
export const isFunction = (node: unknown): node is Node & { body: Node; params: Node[] } => isNode(node) && /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ObjectMethod|ClassMethod|ClassPrivateMethod)$/.test(node.type);
export const isJsx = (node: unknown): node is Node & { children: Node[] } => isNode(node) && /^JSX(Element|Fragment)$/.test(node.type);

/** The name after the dot in `a.name` or `a["name"]`. */
export function propertyOf(node: Node): string | undefined {
  const property = node.property as Node;
  return node.computed && !/^(String|Numeric)Literal$/.test(property.type) ? undefined : nameOf(property);
}

/** `toast.error` as ["toast", "error"]. A part that is not a plain name is left out. */
export function dotted(node: Node): string[] {
  const at = bare(node);
  if (isMember(at)) return [...dotted(at.object), propertyOf(at) ?? ""];
  if (isCall(at)) return dotted(at.callee);
  return [nameOf(at) ?? ""];
}

/** Wrappers that do not change the value. */
const WRAPPER = /^(TSAsExpression|TSSatisfiesExpression|TSNonNullExpression|TSTypeAssertion|TypeCastExpression|ParenthesizedExpression|AwaitExpression|ChainExpression|JSXExpressionContainer)$/;
export function bare(node: Node): Node {
  let inner = node;
  while (WRAPPER.test(inner.type)) inner = (inner.expression ?? inner.argument) as Node;
  return inner;
}
