// Character files as YAML text (STORE-001, STORE-002). The engine validates and builds plain
// objects; this module only turns YAML into plain objects and back.
import {
  type CharacterFile,
  CharacterFileError,
  type JsonObject,
  type Problem,
  readCharacter,
  toDocument,
} from "@telescope/character";
import { CST, Document, Lexer, parseDocument, Scalar, visit } from "yaml";

/** The largest character file read, in UTF-8 bytes (1 MiB). */
export const MAX_FILE_BYTES = 1_048_576;

/** What each source token the YAML reader must never act on gives as a problem. */
const FORBIDDEN: Partial<Record<CST.TokenType, (source: string) => string>> = {
  alias: (source) =>
    `aliases are not allowed (${JSON.stringify(source)}); write the value out in full`,
  anchor: (source) =>
    `anchors are not allowed (${JSON.stringify(source)}); remove the anchor`,
  tag: (source) =>
    `explicit tags are not allowed (${JSON.stringify(source)}); remove the tag`,
};

/**
 * Every alias, anchor and explicit tag in `text`, at the offset where it starts. It reads the
 * lexer's tokens, which hold every character of the text in order plus control tokens of their own, so
 * a tag the parser cannot resolve is found too, and the cost is linear in the text.
 */
function forbiddenTokens(text: string): { at: number; message: string }[] {
  const found: { at: number; message: string }[] = [];
  let at = 0;
  for (const token of new Lexer().lex(text)) {
    if (
      token === CST.DOCUMENT ||
      token === CST.FLOW_END ||
      token === CST.SCALAR
    )
      continue;
    const type = CST.tokenType(token);
    const message = type === null ? undefined : FORBIDDEN[type];
    if (message !== undefined) found.push({ at, message: message(token) });
    at += token.length;
  }
  return found;
}

/**
 * A function giving the 1-based `<line>:<column>` of an offset in `text`, counted from the text
 * itself (YAML's line breaks: LF, CRLF and a lone CR), so a parser error can't put it on the wrong
 * line.
 */
function positions(text: string): (at: number) => string {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit === 0x0a || (unit === 0x0d && text.charCodeAt(i + 1) !== 0x0a))
      starts.push(i + 1);
  }
  return (at) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] ?? 0) <= at) lo = mid;
      else hi = mid - 1;
    }
    return `${lo + 1}:${at - (starts[lo] ?? 0) + 1}`;
  };
}

/**
 * The number of bytes `text` takes as UTF-8. A lone surrogate counts as the three bytes of the
 * U+FFFD that `TextEncoder` writes for it.
 */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (
      unit >= 0xd800 &&
      unit <= 0xdbff &&
      (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00
    ) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * Reads a character file from YAML text (STORE-001). Throws `CharacterFileError`, and no other
 * error: problems in the YAML itself have a `<line>:<column>` path, and problems in the document
 * come from `readCharacter`.
 */
export function parseCharacterYaml(text: string): CharacterFile {
  if (utf8Length(text) > MAX_FILE_BYTES) {
    throw new CharacterFileError([
      {
        path: "",
        message: "the file is larger than 1 MiB (1,048,576 bytes of UTF-8)",
      },
    ]);
  }
  const doc = parseDocument(text, {
    prettyErrors: false,
    version: "1.2",
    schema: "core",
    // Merge keys copy values as aliases do; they stay off whatever a `%YAML` directive says.
    merge: false,
    uniqueKeys: true,
    stringKeys: true,
  });
  // Aliases are rejected before the document is converted, so none is ever expanded, and tags
  // because the core schema would turn `!!binary` and the like into objects that are not JSON.
  const found = forbiddenTokens(text);
  for (const e of [...doc.errors, ...doc.warnings]) {
    // Every explicit tag is already reported, resolved or not.
    if (e.code === "TAG_RESOLVE_FAILED") continue;
    found.push({
      at: e.pos[0],
      message: `invalid YAML: ${JSON.stringify(String(e.message))}`,
    });
  }
  if (found.length > 0) {
    const position = positions(text);
    found.sort((a, b) => a.at - b.at);
    throw new CharacterFileError(
      found.map(({ at, message }): Problem => ({
        path: position(at),
        message,
      })),
    );
  }
  return readCharacter(doc.toJS({ maxAliasCount: 0 }));
}

/** How a string is written: a block when it has several lines, quoted when YAML would misread it. */
function stringStyle(value: string): Scalar.Type {
  // YAML 1.1 reads NEL, LS and PS as line breaks; only a double-quoted scalar can escape them.
  if (/[\u0085\u2028\u2029]/u.test(value)) return Scalar.QUOTE_DOUBLE;
  if (value.includes("\n")) return Scalar.BLOCK_LITERAL;
  // YAML 1.1 reads `=` as its value key and `<<` as a merge key.
  if (value === "=" || value === "<<") return Scalar.QUOTE_DOUBLE;
  // Plain where the library finds it safe: `compat` makes it quote what YAML 1.1 would misread.
  return Scalar.PLAIN;
}

/**
 * Writes a character file as YAML text (STORE-002): `toDocument(file)` in block style, unwrapped,
 * with LF line ends and one trailing newline, read the same by YAML 1.1 and 1.2 readers.
 */
export function stringifyCharacterYaml(file: CharacterFile): string {
  return yamlText(toDocument(file));
}

function yamlText(value: JsonObject): string {
  const doc = new Document(value, {
    version: "1.2",
    schema: "core",
    compat: "yaml-1.1",
    aliasDuplicateObjects: false,
  });
  visit(doc, {
    Scalar(_key, node) {
      if (typeof node.value === "string") node.type = stringStyle(node.value);
    },
  });
  // The library leaves NEL, LS and PS raw, and YAML 1.1 reads them as line breaks. Each one is now
  // inside a double-quoted scalar (keys are fixed ASCII), where the escape is valid in 1.1 and 1.2.
  return doc
    .toString({ lineWidth: 0 })
    .replaceAll("\u0085", "\\N")
    .replaceAll("\u2028", "\\L")
    .replaceAll("\u2029", "\\P");
}

/** The bytes of the `history:` key line that `stringifyCharacterYaml` writes before the records. */
export const HISTORY_HEADER_BYTES = "history:\n".length;

/**
 * The UTF-8 bytes each history record takes in `text`, which is `stringifyCharacterYaml` of a file of
 * `records` history records, one entry per record; `undefined` when the history does not split into
 * that many blocks. Only an estimate for a caller to confirm: it does not read the record's text.
 */
export function historyRecordBytes(
  text: string,
  records: number,
): number[] | undefined {
  if (records === 0) return [];
  // `history` is the last key, and no line inside a block scalar starts at the left margin.
  const header = text.lastIndexOf("\nhistory:\n");
  if (header < 0) return undefined;
  const body = text.slice(header + 1 + HISTORY_HEADER_BYTES);
  // A record starts at a `-` indented two spaces; the lines inside a record are indented more.
  const starts = [...body.matchAll(/(?:^|\n)(?= {2}- )/g)].map(
    (m) => m.index + (m[0] === "\n" ? 1 : 0),
  );
  if (starts.length !== records) return undefined;
  return starts.map((start, i) =>
    utf8Length(body.slice(start, starts[i + 1] ?? body.length)),
  );
}
