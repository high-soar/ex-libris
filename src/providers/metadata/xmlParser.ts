export interface XmlElementMatch {
  readonly attributes: Readonly<Record<string, string>>;
  readonly text: string;
}

export function decodeXmlEntities(_input: string): string {
  return "";
}

export function extractXmlBlocks(_xml: string, _tagName: string): string[] {
  return [];
}

export function extractXmlElements(
  _xmlFragment: string,
  _tagName: string,
): XmlElementMatch[] {
  return [];
}

export function extractFirstXmlText(
  _xmlFragment: string,
  _tagName: string,
): string | null {
  return null;
}

export function stripHtmlToPlainText(
  _input: string | null | undefined,
): string | null {
  return null;
}
