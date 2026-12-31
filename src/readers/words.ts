import { readable } from "../names.js";

/** Put the text on one line, and drop characters that nobody sees. */
export const tidy = (text: string): string => text.replace(/[\u00AD\u200B\u2060\uFEFF]/g, "").replace(/\s+/g, " ").trim();

export const hasWords = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);

/** Attributes and settings that hold wording. */
const WORDING: Record<string, string> = {
  alt: "Image description", title: "Title", placeholder: "Placeholder", label: "Label", "aria-label": "Screen reader text", ariaLabel: "Screen reader text",
  "aria-description": "Screen reader text", "aria-roledescription": "Screen reader text", "aria-valuetext": "Screen reader text", "aria-placeholder": "Placeholder",
  description: "Description", heading: "Heading", subtitle: "Subtitle", subheading: "Subheading", caption: "Caption", tooltip: "Tooltip",
  hint: "Hint", message: "Message", text: "Text",
};
const ENDING = /[a-z\d](Label|Title|Subtitle|Text|Placeholder|Message|Description|Tooltip|Heading|Caption|Hint)$/;

/** What an attribute shows, such as "Placeholder". Nothing when it does not hold wording. */
export function kindOfAttribute(name: string, element: string | undefined, more: ReadonlySet<string>): string | undefined {
  if (name === "title" && element && /^[a-z]/.test(element)) return "Tooltip";
  return (Object.hasOwn(WORDING, name) ? WORDING[name] : undefined) ?? (ENDING.test(name) || more.has(name) ? readable(name) : undefined);
}

const ELEMENTS: [RegExp, string][] = [
  [/^title$/, "Page title"],
  [/^h[1-6]$|(Heading|Title)$/, "Heading"],
  [/^button$|(Button|Btn)$/, "Button"],
  [/^a$|(Link|Anchor)$/, "Link"],
  [/^(label|legend)$|Label$/, "Label"],
  [/^option$|(Option|SelectItem)$/, "Option"],
  [/MenuItem$|DropdownItem$|CommandItem$/, "Menu item"],
  [/^Tab$|(TabsTrigger|TabTrigger|Tab)$/, "Tab"],
  [/^th$|(TableHead|HeaderCell)$/, "Table heading"],
  [/Tooltip|Hint$/, "Hint"],
  [/(Badge|Chip|Tag)$/, "Badge"],
  [/(Alert|Toast|Message|Error|Callout|Banner)$/, "Message"],
  [/Description$|HelperText$/, "Description"],
  [/^li$|ListItem$/, "List item"],
];
/** Elements that say nothing about what is in them. */
const THROUGH = /^(div|span|section|article|main|header|footer|aside|nav|strong|b|em|i|small|u|s|mark|sup|sub|center|font|Fragment|React\.Fragment|Trans)$/;

/** What the user sees, going from the inside to the outside: "Button" for `<Button><span>`. */
export function kindOfElement(elements: string[]): string {
  for (const name of [...elements].reverse()) {
    const kind = ELEMENTS.find(([test]) => test.test(name))?.[1];
    if (kind) return kind;
    if (!THROUGH.test(name)) break;
  }
  return "Text";
}

const ENDINGS = /\.(com|org|net|io|dev|app|co|ai|me|edu|gov|eu|uk|de|fr|in|png|jpg|pdf|csv|json|txt)$/i;

/** A key of a translation, such as `checkout.pay`. A website is not one. */
export const isKey = (text: string): boolean => /^[a-z][\w-]*([.:][\w-]+)+$/i.test(text) && !ENDINGS.test(text);

/** Texts for programs: `text-red-500`, `userName`, `MAX_SIZE`, `/login` and the like. */
export function isCode(text: string): boolean {
  if (isKey(text)) return true;
  if (/\s/.test(text)) return isClasses(text);
  return /^([a-z][A-Za-z\d]*([._:/-][A-Za-z\d[\]%#.]+)+|[a-z]+\d*[A-Z][A-Za-z\d]*|[A-Z\d]+(_[A-Z\d]+)+|[a-z]+:\/\/\S*|[./#@$]\S*|--\S+)$/.test(text) && !/@|^\S+\.\w+$/.test(text.slice(1));
}

/** Settings that no user sees, whatever is in them. */
const HIDDEN = /^(id|key|ref|d|type|variant|src|href|to|path|url|method|target|rel|role|lang|pattern|accept|sizes|srcSet|viewBox|transform|points|font|query|sql|event|displayName|locale|timeZone|system|prompt|instructions)$|^data-|(Id|Key|Url|Path|Format|Query|Event|EventName|Family|Prompt|Instructions)$/;
export const isHidden = (name: string): boolean => HIDDEN.test(name);

/** Written for people: "Pick a plan", but not "pick-a-plan" or "SELECT id FROM plans". */
export function isSentence(text: string): boolean {
  if (!/^["'“‘(¿¡]?[\p{Lu}{[]/u.test(text) || /^(SELECT|INSERT|UPDATE|DELETE|WITH|CREATE|ALTER)\s/.test(text)) return false;
  const words = text.replace(/\{[^{}]*\}/g, "0").match(/(?<=^|[\s("'“‘/[])[\p{L}][\p{L}'’-]*(?=[\s.,!?:;…)"'”’\]/]|$)/gu) ?? [];
  return words.length >= 2 && !isClasses(text);
}

/** A list of CSS classes, such as `flex items-center text-sm`. */
function isClasses(text: string): boolean {
  const words = text.trim().split(/\s+/);
  return words.every((word) => /^[!-]?[a-z@[*&][^\s'"’,!?]*$/.test(word)) && words.filter((word) => /[-:[]/.test(word)).length * 2 >= words.length;
}
