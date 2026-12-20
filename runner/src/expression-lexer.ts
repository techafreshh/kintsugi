/**
 * Safe expression lexer and AST contract (issue #99): tokenizes the supported
 * expression/Code subset without evaluating it or touching host objects.
 */
export type ExpressionNode =
  | { type: "Literal"; value: unknown }
  | { type: "Identifier"; name: string }
  | { type: "TemplateLiteral"; quasis: string[]; expressions: ExpressionNode[] }
  | { type: "ArrayExpression"; elements: Array<ExpressionNode | null | SpreadElement> }
  | { type: "ObjectExpression"; properties: ObjectProperty[] }
  | { type: "UnaryExpression"; operator: string; argument: ExpressionNode }
  | { type: "BinaryExpression"; operator: string; left: ExpressionNode; right: ExpressionNode }
  | { type: "ConditionalExpression"; test: ExpressionNode; consequent: ExpressionNode; alternate: ExpressionNode }
  | { type: "MemberExpression"; object: ExpressionNode; property: ExpressionNode; computed: boolean; optional: boolean }
  | { type: "CallExpression"; callee: ExpressionNode; arguments: Array<ExpressionNode | SpreadElement>; optional: boolean }
  | { type: "ArrowFunctionExpression"; params: string[]; body: ExpressionNode | BlockStatement };

export interface SpreadElement { type: "SpreadElement"; argument: ExpressionNode }
export interface ObjectProperty { type: "Property" | "SpreadProperty"; key?: string; keyNode?: ExpressionNode; value: ExpressionNode }
export interface BlockStatement { type: "BlockStatement"; body: Statement[] }
export interface VariableDeclaration { type: "VariableDeclaration"; kind: "const" | "let" | "var"; declarations: Array<{ id: string; init: ExpressionNode | null }> }
export interface ReturnStatement { type: "ReturnStatement"; argument: ExpressionNode | null }
export interface ExpressionStatement { type: "ExpressionStatement"; expression: ExpressionNode }
export type Statement = VariableDeclaration | ReturnStatement | ExpressionStatement | BlockStatement;


export type TemplatePart = { type: "text"; value: string } | { type: "expr"; source: string };
export interface Token { kind: "number" | "string" | "identifier" | "punct" | "template" | "eof"; value: string; parts?: TemplatePart[] }

const PUNCTUATORS = [
  "===", "!==", ">>>", "**", "==", "!=", "<=", ">=", "&&", "||", "??", "?.",
  "=>", "<<", ">>", "...", "++", "--", "+=", "-=", "*=", "/=", "%=", "&=",
  "|=", "^=", "+", "-", "*", "/", "%", "<", ">", "!", "~", "&", "|", "^",
  "?", ":", "=", ";", ",", ".", "(", ")", "[", "]", "{", "}",
];

function decodeEscapes(raw: string): string {
  let result = "";
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index] as string;
    if (char !== "\\") { result += char; continue; }
    index += 1;
    const escape = raw[index];
    if (escape === undefined) break;
    switch (escape) {
      case "n": result += "\n"; break;
      case "r": result += "\r"; break;
      case "t": result += "\t"; break;
      case "b": result += "\b"; break;
      case "f": result += "\f"; break;
      case "v": result += "\v"; break;
      case "0": result += "\0"; break;
      case "u": {
        const hex = raw.slice(index + 1, index + 5);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new Error("invalid unicode escape");
        result += String.fromCharCode(parseInt(hex, 16));
        index += 4;
        break;
      }
      case "x": {
        const hex = raw.slice(index + 1, index + 3);
        if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new Error("invalid hex escape");
        result += String.fromCharCode(parseInt(hex, 16));
        index += 2;
        break;
      }
      default: result += escape;
    }
  }
  return result;
}

function skipQuoted(source: string, start: number): number {
  const quote = source[start];
  let index = start + 1;
  while (index < source.length) {
    if (source[index] === "\\") { index += 2; continue; }
    if (source[index] === quote) return index + 1;
    index += 1;
  }
  throw new Error("unterminated string literal");
}

function scanTemplate(source: string, start: number): { end: number; parts: TemplatePart[] } {
  const parts: TemplatePart[] = [];
  let text = "";
  let index = start + 1;
  while (index < source.length) {
    const char = source[index] as string;
    if (char === "\\") {
      text += char;
      if (index + 1 < source.length) text += source[index + 1] as string;
      index += 2;
      continue;
    }
    if (char === "`") {
      parts.push({ type: "text", value: decodeEscapes(text) });
      return { end: index + 1, parts };
    }
    if (char === "$" && source[index + 1] === "{") {
      parts.push({ type: "text", value: decodeEscapes(text) });
      text = "";
      index += 2;
      const expressionStart = index;
      let depth = 1;
      while (index < source.length && depth > 0) {
        const current = source[index] as string;
        if (current === "'" || current === '"') { index = skipQuoted(source, index); continue; }
        if (current === "`") { index = scanTemplate(source, index).end; continue; }
        if (current === "/" && source[index + 1] === "/") {
          index += 2;
          while (index < source.length && source[index] !== "\n") index += 1;
          continue;
        }
        if (current === "/" && source[index + 1] === "*") {
          const end = source.indexOf("*/", index + 2);
          if (end < 0) throw new Error("unterminated comment");
          index = end + 2;
          continue;
        }
        if (current === "{") depth += 1;
        else if (current === "}") {
          depth -= 1;
          if (depth === 0) break;
        }
        index += 1;
      }
      if (depth !== 0) throw new Error("unterminated template expression");
      parts.push({ type: "expr", source: source.slice(expressionStart, index) });
      index += 1;
      continue;
    }
    text += char;
    index += 1;
  }
  throw new Error("unterminated template literal");
}

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < source.length) {
    const char = source[index] as string;
    if (/\s/.test(char)) { index += 1; continue; }
    if (char === "/" && source[index + 1] === "/") {
      index += 2;
      while (index < source.length && source[index] !== "\n") index += 1;
      continue;
    }
    if (char === "/" && source[index + 1] === "*") {
      const end = source.indexOf("*/", index + 2);
      if (end < 0) throw new Error("unterminated comment");
      index = end + 2;
      continue;
    }
    if (char === "'" || char === '"') {
      const end = skipQuoted(source, index);
      tokens.push({ kind: "string", value: decodeEscapes(source.slice(index + 1, end - 1)) });
      index = end;
      continue;
    }
    if (char === "`") {
      const template = scanTemplate(source, index);
      tokens.push({ kind: "template", value: "", parts: template.parts });
      index = template.end;
      continue;
    }
    if (/[0-9]/.test(char) || (char === "." && /[0-9]/.test(source[index + 1] ?? ""))) {
      const match = /^(?:0[xX][0-9a-fA-F]+|0[oO][0-7]+|0[bB][01]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(source.slice(index));
      if (match === null) throw new Error("invalid number literal");
      const value = Number(match[0]);
      if (!Number.isFinite(value)) throw new Error("invalid number literal");
      tokens.push({ kind: "number", value: match[0] });
      index += match[0].length;
      continue;
    }
    if (/[A-Za-z_$]/.test(char)) {
      const match = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(source.slice(index)) as RegExpExecArray;
      tokens.push({ kind: "identifier", value: match[0] });
      index += match[0].length;
      continue;
    }
    if (char === "?" && source[index + 1] === "." && !/[0-9]/.test(source[index + 2] ?? "")) {
      tokens.push({ kind: "punct", value: "?." });
      index += 2;
      continue;
    }
    const punct = PUNCTUATORS.find((candidate) => source.startsWith(candidate, index));
    if (punct !== undefined) {
      tokens.push({ kind: "punct", value: punct });
      index += punct.length;
      continue;
    }
    throw new Error(`unsupported token '${char}'`);
  }
  tokens.push({ kind: "eof", value: "" });
  return tokens;
}

