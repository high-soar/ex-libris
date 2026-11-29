export interface XmlElementMatch {
  readonly attributes: Readonly<Record<string, string>>;
  readonly text: string;
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

const ENTITY_PATTERN =
  /&(#(?:x|X)[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|nbsp);/g;
const CDATA_SEGMENT_PATTERN = /<!\[CDATA\[([\s\S]*?)\]\]>/g;
const ATTRIBUTE_PATTERN = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const HTML_BREAK_PATTERN = /<(?:br\s*\/?|\/(?:p|div|li))>/gi;
const HTML_TAG_PATTERN = /<[^>]*>/g;
const LINE_EDGE_SPACES_PATTERN = /[ \t]*\n[ \t]*/g;
const EXCESS_NEWLINES_PATTERN = /\n{3,}/g;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function decodeXmlEntities(input: string): string {
  return input.replace(ENTITY_PATTERN, (match, token: string) => {
    if (token.startsWith("#x") || token.startsWith("#X")) {
      const codePoint = Number.parseInt(token.slice(2), 16);
      return codePoint >= 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : match;
    }
    if (token.startsWith("#")) {
      const codePoint = Number.parseInt(token.slice(1), 10);
      return codePoint >= 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : match;
    }
    return NAMED_ENTITIES[token];
  });
}

function decodeXmlContent(raw: string): string {
  let result = "";
  let lastIndex = 0;
  CDATA_SEGMENT_PATTERN.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = CDATA_SEGMENT_PATTERN.exec(raw)) !== null) {
    result += decodeXmlEntities(raw.slice(lastIndex, match.index));
    result += match[1];
    lastIndex = match.index + match[0].length;
  }

  result += decodeXmlEntities(raw.slice(lastIndex));
  return result.trim();
}

function parseAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  ATTRIBUTE_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ATTRIBUTE_PATTERN.exec(rawAttrs)) !== null) {
    const attrName = match[1];
    const attrValue = match[2] ?? match[3];
    attrs[attrName] = decodeXmlEntities(attrValue);
  }
  return attrs;
}

export function extractXmlBlocks(xml: string, tagName: string): string[] {
  const escaped = escapeRegex(tagName);
  const pattern = new RegExp(
    `<${escaped}(?:\\s[^>]*)?(?<!\\/)>([\\s\\S]*?)<\\/${escaped}>`,
    "g",
  );
  const blocks: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml)) !== null) {
    blocks.push(match[1]);
  }
  return blocks;
}

export function extractXmlElements(
  xmlFragment: string,
  tagName: string,
): XmlElementMatch[] {
  const escaped = escapeRegex(tagName);
  const pattern = new RegExp(
    `<${escaped}((?:\\s[^>]*)?)(?<!\\/)>([\\s\\S]*?)<\\/${escaped}>`,
    "g",
  );
  const elements: XmlElementMatch[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xmlFragment)) !== null) {
    const rawAttrs = match[1];
    const rawInner = match[2];
    elements.push({
      attributes: rawAttrs.length > 0 ? parseAttributes(rawAttrs) : {},
      text: decodeXmlContent(rawInner),
    });
  }
  return elements;
}

export function extractFirstXmlText(
  xmlFragment: string,
  tagName: string,
): string | null {
  const elements = extractXmlElements(xmlFragment, tagName);
  for (const element of elements) {
    if (element.text.length > 0) {
      return element.text;
    }
  }
  return null;
}

export function stripHtmlToPlainText(
  input: string | null | undefined,
): string | null {
  if (!input) {
    return null;
  }

  const normalized = decodeXmlEntities(
    input
      .replace(/\r\n?/g, "\n")
      .replace(HTML_BREAK_PATTERN, "\n")
      .replace(HTML_TAG_PATTERN, ""),
  )
    .replace(LINE_EDGE_SPACES_PATTERN, "\n")
    .replace(EXCESS_NEWLINES_PATTERN, "\n\n")
    .trim();

  return normalized.length > 0 ? normalized : null;
}
