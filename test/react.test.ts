import { describe, expect, test } from "vitest";
import { readReact } from "../src/readers/react.js";
import { component } from "./fixture.js";

const read = (source: string, file = "a.tsx", more: Partial<Parameters<typeof readReact>[2]> = {}) => readReact(source, file, { functions: [], attributes: [], ...more });
const sure = (source: string, file?: string, more = {}): string[] => read(source, file, more).filter(({ unsure }) => !unsure).map(({ kind, text }) => `${kind}: ${text}`);
/** The wording in the content of a component. */
const inside = (content: string, before = ""): string[] => sure(component(content, "Card", before));

describe("what users see", () => {
  test.for<[string, string, string[]]>([
    ["text on several lines", "<p>\n  Pay now,\n  or later.\n</p>", ["Text: Pay now, or later."]],
    ["a variable", "<p>Hello {name}</p>", ["Text: Hello {name}"]],
    ["a template", "<p>{`Hello ${user.name}`}</p>", ["Text: Hello {name}"]],
    ["texts put together", '<p>{"Hello " + name}</p>', ["Text: Hello {name}"]],
    ["a link in a sentence", "<p>Read the <a href='/terms'>terms</a> first.</p>", ["Text: Read the terms first."]],
    ["two texts", "<div><h1>Checkout</h1><button>Pay now</button></div>", ["Heading: Checkout", "Button: Pay now"]],
    ["a condition", '<button>{isOpen ? "Close" : "Open"}</button>', ["Button: Close", "Button: Open"]],
    ["a condition in a sentence", '<p>The shop is {isOpen ? "open" : "closed"} today</p>', ["Text: The shop is [open / closed] today"]],
    ["only sometimes", "<p>{count > 0 && <b>Few left</b>}</p>", ["Text: Few left"]],
    ["a list", '<ul>{items.map((item) => <li key={item.id}>Order {item.number}</li>)}</ul>', ["List item: Order {number}"]],
    ["a tag that is a component", "<Button variant='primary'>Save</Button>", ["Button: Save"]],
    ["signs written in HTML", "<p>Terms &amp; conditions</p>", ["Text: Terms & conditions"]],
    ["another language", "<p>अभी भुगतान करें</p>", ["Text: अभी भुगतान करें"]],
  ])("%s", ([, content, expected]) => {
    expect(inside(content)).toEqual(expected);
  });

  test("attributes that can be seen or heard", () => {
    expect(inside('<div><input placeholder="Your name" aria-label="Name" /><img alt="A red bike" src="/bike.png" /><Field label="Email" /><i title="Close this" /></div>')).toEqual(
      ["Placeholder: Your name", "Screen reader text: Name", "Image description: A red bike", "Label: Email", "Tooltip: Close this"],
    );
  });

  test("messages, errors of a form, and the title of the page", () => {
    const code = 'toast.error("Could not save"); if (!confirm("Delete this order?")) return null; document.title = "Your orders"; const schema = z.object({ email: z.string().email("Enter a real address") });';
    expect(inside("<p />", code).sort()).toEqual(["Error message: Enter a real address", "Message: Could not save", "Message: Delete this order?", "Page title: Your orders"]);
  });

  test("functions and attributes from the config", () => {
    const source = component('<Card footnote="No extra cost" onClick={() => notify("Order sent")} />', "Page");
    const without = sure(source);
    const configured = sure(source, "a.tsx", { functions: ["notify"], attributes: ["footnote"] });
    expect(without).not.toContain("Message: Order sent");
    expect(configured).toEqual(["Footnote: No extra cost", "Message: Order sent"]);
  });

  test("a text that is written somewhere else in the file", () => {
    expect(inside("<p>{LABELS.open}</p>", 'const LABELS = { open: "Open now" };')).toEqual(["Text: Open now"]);
    expect(inside("<button>{label}</button>", 'const label = isOpen ? "Hide details" : "Show details";')).toEqual(["Button: Hide details", "Button: Show details"]);
  });

  test("the text in a translation call, but not its key", () => {
    expect(inside('<p>{t("checkout.pay")}</p>')).toEqual([]);
    expect(inside('<p>{t("Save changes")}</p>')).toEqual(["Text: Save changes"]);
    expect(inside('<p>{t("pay", "Pay now")}</p>')).toEqual(["Text: Pay now"]);
    expect(inside('<FormattedMessage id="pay" defaultMessage="Pay {amount} now" />')).toEqual(["Text: Pay {amount} now"]);
  });

  test("texts that are marked for translation, as in Lingui", () => {
    expect(inside("<input placeholder={_(msg`Search orders`)} />")).toEqual(["Placeholder: Search orders"]);
    expect(inside("<p>{i18n._(isOpen ? msg`Close it` : msg`Open it`)}</p>")).toEqual(["Text: Close it", "Text: Open it"]);
    expect(inside("<p>{name || t`Person ${count}`}</p>")).toEqual(["Text: Person {count}"]);
    expect(inside("<p />", "toast({ title: _(msg`Order blocked`) }); z.string().refine(ok, { message: msg`Enter another name`.id });")).toEqual(["Message: Order blocked", "Error message: Enter another name"]);
    expect(inside("<p>{t(`Hello ${name}, welcome`)}{t(`errors.${name}`)}</p>")).toEqual(["Text: Hello {name}, welcome"]);
  });

  test("the line of the text, and not of its element", () => {
    expect(read("export const Card = () => (\n  <p>\n    Pay now\n  </p>\n);")[0]).toMatchObject({ text: "Pay now", place: "Card", line: 3 });
  });
});

describe("what is not wording", () => {
  test.for<[string, string]>([
    ["classes", '<div className="flex items-center" class="Big Title" />'],
    ["classes that are chosen", '<div className={cn("px-2 text-sm", isOpen ? "bg-red-500" : "bg-blue-500")} />'],
    ["addresses and ids", '<a href="/pay now" id="Pay" data-testid="Pay button" key="Pay" />'],
    ["a comparison", '<div>{status === "Not paid" && <Icon />}</div>'],
    ["a type and a variant", '<Button type="submit" variant="Primary" size="lg" />'],
    ["a number and a sign", "<p>{count + 1} / 10 – {name}</p>"],
    ["styles", "<style>{`.a { color: red }`}</style>"],
    ["a comment", "<p>{/* Remove this later */}</p>"],
  ])("%s", ([, content]) => {
    expect(inside(content).filter((one) => !/^Text: \{count\}/.test(one))).toEqual([]);
  });

  test("types, conditions and imports in TypeScript", () => {
    const source = `import { Button } from "Some Library";
type Props<T extends "Not wording"> = { state: "Also not" | "Never shown"; list: Array<T> };
enum Mode { Dark = "Dark mode" }
const pick = <T,>(list: T[], other: T) => (list.length > 1 && list.length < 5 ? list[0] : other);
function assert(value: unknown): asserts value is string { if (typeof value !== "string") throw new Error("Wrong type given"); }
export const Card = ({ state }: Props<"Not wording">) => <p>{state as "Also not"}</p>;`;
    expect(sure(source)).toEqual([]);
  });

  test("logs and numbers for marketing", () => {
    expect(inside("<p />", 'console.error("Could not load the list"); analytics.track("Clicked Pay Button", { label: "Pay Button" }); logger.info("User went away");')).toEqual([]);
  });

  test("a file that shows nothing is not certain", () => {
    const source = 'export function problem() {\n  return "Please try again later";\n}\n';
    expect(read(source, "server.ts")).toMatchObject([{ text: "Please try again later", unsure: true }]);
    expect(sure(source, "server.ts", { shows: () => true })).toEqual(["Text: Please try again later"]);
  });

  test("a file with a mistake is not read by half", () => {
    expect(() => read("export const A = () => <p>Pay now</div>;")).toThrow();
  });
});
