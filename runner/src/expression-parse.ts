/**
 * Safe expression/code parser (issue #99): parses tokenized n8n
 * expression/Code subset into an AST; unsupported syntax throws.
 */
import {
  tokenize,
  type BlockStatement,
  type ExpressionNode,
  type ObjectProperty,
  type SpreadElement,
  type Statement,
  type Token,
  type VariableDeclaration,
} from "./expression-lexer.js";

const FORBIDDEN_OBJECT_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const UNSUPPORTED_KEYWORDS = new Set([
  "function", "class", "new", "this", "super", "import", "export", "await",
  "yield", "delete", "while", "for", "do", "if", "else", "switch", "case",
  "try", "catch", "finally", "throw", "with", "debugger", "enum", "extends",
  "static", "in", "instanceof",
]);
const UNSUPPORTED_STATEMENT_KEYWORDS = new Set([
  "if", "for", "while", "do", "switch", "try", "throw", "function", "class",
  "import", "export", "with", "debugger", "async",
]);
const BINARY_PRECEDENCE: Readonly<Record<string, number>> = {
  "??": 1, "||": 2, "&&": 3, "|": 4, "^": 5, "&": 6, "==": 7, "!=": 7,
  "===": 7, "!==": 7, "<": 8, "<=": 8, ">": 8, ">=": 8, "<<": 9, ">>": 9,
  ">>>": 9, "+": 10, "-": 10, "*": 11, "/": 11, "%": 11, "**": 12,
};

class Parser {
  private index = 0;
  constructor(private readonly tokens: Token[]) {}

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.index + offset, this.tokens.length - 1)] as Token;
  }

  private next(): Token {
    const token = this.peek();
    if (token.kind !== "eof") this.index += 1;
    return token;
  }

  private isPunct(value: string): boolean {
    const token = this.peek();
    return token.kind === "punct" && token.value === value;
  }

  private matchPunct(value: string): boolean {
    if (!this.isPunct(value)) return false;
    this.index += 1;
    return true;
  }

  private expectPunct(value: string): void {
    if (!this.matchPunct(value)) throw new Error(`expected '${value}'`);
  }

  parseProgram(): Statement[] { return this.parseStatementList(null); }

  parseExpressionOnly(): ExpressionNode {
    const expression = this.parseAssignment();
    while (this.matchPunct(";")) { /* tolerate trailing semicolons */ }
    const trailing = this.peek();
    if (trailing.kind !== "eof") throw new Error(`unexpected token '${trailing.value}'`);
    return expression;
  }

  private parseStatementList(end: string | null): Statement[] {
    const statements: Statement[] = [];
    for (;;) {
      while (this.matchPunct(";")) { /* skip empty statements */ }
      const token = this.peek();
      if (token.kind === "eof") {
        if (end !== null) throw new Error(`expected '${end}'`);
        break;
      }
      if (end !== null && this.isPunct(end)) break;
      statements.push(this.parseStatement());
    }
    return statements;
  }

  private parseStatement(): Statement {
    const token = this.peek();
    if (token.kind === "identifier" && ["const", "let", "var"].includes(token.value)) {
      return this.parseVariableDeclaration();
    }
    if (token.kind === "identifier" && token.value === "return") {
      this.next();
      if (this.isPunct(";") || this.peek().kind === "eof" || this.isPunct("}")) {
        this.matchPunct(";");
        return { type: "ReturnStatement", argument: null };
      }
      const argument = this.parseAssignment();
      this.matchPunct(";");
      return { type: "ReturnStatement", argument };
    }
    if (token.kind === "identifier" && UNSUPPORTED_STATEMENT_KEYWORDS.has(token.value)) {
      throw new Error(`unsupported statement '${token.value}'`);
    }
    if (this.isPunct("{")) {
      const block = this.parseBlock();
      this.matchPunct(";");
      return block;
    }
    const expression = this.parseAssignment();
    this.matchPunct(";");
    return { type: "ExpressionStatement", expression };
  }

  private parseVariableDeclaration(): VariableDeclaration {
    const kind = this.next().value as "const" | "let" | "var";
    const declarations: Array<{ id: string; init: ExpressionNode | null }> = [];
    for (;;) {
      const nameToken = this.next();
      if (
        nameToken.kind !== "identifier" ||
        UNSUPPORTED_KEYWORDS.has(nameToken.value) ||
        FORBIDDEN_OBJECT_KEYS.has(nameToken.value)
      ) {
        throw new Error("invalid variable name");
      }
      let init: ExpressionNode | null = null;
      if (this.matchPunct("=")) init = this.parseAssignment();
      declarations.push({ id: nameToken.value, init });
      if (!this.matchPunct(",")) break;
    }
    this.matchPunct(";");
    return { type: "VariableDeclaration", kind, declarations };
  }

  private parseBlock(): BlockStatement {
    this.expectPunct("{");
    const body = this.parseStatementList("}");
    this.expectPunct("}");
    return { type: "BlockStatement", body };
  }

  private parseAssignment(): ExpressionNode {
    const arrow = this.tryArrowHeader();
    if (arrow !== null) return this.parseArrowBody(arrow);
    return this.parseConditional();
  }

  private tryArrowHeader(): string[] | null {
    const save = this.index;
    const first = this.peek();
    if (
      first.kind === "identifier" &&
      !UNSUPPORTED_KEYWORDS.has(first.value) &&
      !FORBIDDEN_OBJECT_KEYS.has(first.value)
    ) {
      const second = this.peek(1);
      if (second.kind === "punct" && second.value === "=>") {
        this.next();
        this.next();
        return [first.value];
      }
    }
    if (!this.isPunct("(")) return null;
    this.next();
    const params: string[] = [];
    if (!this.isPunct(")")) {
      for (;;) {
        const token = this.peek();
        if (
          token.kind !== "identifier" ||
          UNSUPPORTED_KEYWORDS.has(token.value) ||
          FORBIDDEN_OBJECT_KEYS.has(token.value)
        ) {
          this.index = save;
          return null;
        }
        params.push(token.value);
        this.next();
        if (this.matchPunct(",")) {
          if (this.isPunct(")")) break;
          continue;
        }
        break;
      }
    }
    if (!this.matchPunct(")") || !this.matchPunct("=>")) {
      this.index = save;
      return null;
    }
    return params;
  }

  private parseArrowBody(params: string[]): ExpressionNode {
    const body = this.isPunct("{") ? this.parseBlock() : this.parseAssignment();
    return { type: "ArrowFunctionExpression", params, body };
  }

  private parseConditional(): ExpressionNode {
    const test = this.parseBinary(1);
    if (!this.matchPunct("?")) return test;
    const consequent = this.parseAssignment();
    this.expectPunct(":");
    const alternate = this.parseAssignment();
    return { type: "ConditionalExpression", test, consequent, alternate };
  }

  private parseBinary(minimumPrecedence: number): ExpressionNode {
    let left = this.parseUnary();
    for (;;) {
      const token = this.peek();
      if (token.kind !== "punct") break;
      const precedence = BINARY_PRECEDENCE[token.value];
      if (precedence === undefined || precedence < minimumPrecedence) break;
      this.next();
      const nextMinimum = token.value === "**" ? precedence : precedence + 1;
      const right = this.parseBinary(nextMinimum);
      left = { type: "BinaryExpression", operator: token.value, left, right };
    }
    return left;
  }

  private parseUnary(): ExpressionNode {
    const token = this.peek();
    const isPunct = token.kind === "punct" && ["!", "-", "+", "~"].includes(token.value);
    const isWord = token.kind === "identifier" && (token.value === "typeof" || token.value === "void");
    if (!isPunct && !isWord) return this.parsePostfix();
    this.next();
    return { type: "UnaryExpression", operator: token.value, argument: this.parseUnary() };
  }

  private parsePostfix(): ExpressionNode {
    let expression = this.parsePrimary();
    for (;;) {
      if (this.matchPunct(".")) {
        const property = this.next();
        if (property.kind !== "identifier") throw new Error("expected property name");
        expression = { type: "MemberExpression", object: expression, property: { type: "Literal", value: property.value }, computed: false, optional: false };
      } else if (this.matchPunct("?.")) {
        if (this.isPunct("(")) {
          expression = { type: "CallExpression", callee: expression, arguments: this.parseCallArguments(), optional: true };
        } else if (this.matchPunct("[")) {
          const property = this.parseAssignment();
          this.expectPunct("]");
          expression = { type: "MemberExpression", object: expression, property, computed: true, optional: true };
        } else {
          const property = this.next();
          if (property.kind !== "identifier") throw new Error("expected property name");
          expression = { type: "MemberExpression", object: expression, property: { type: "Literal", value: property.value }, computed: false, optional: true };
        }
      } else if (this.matchPunct("[")) {
        const property = this.parseAssignment();
        this.expectPunct("]");
        expression = { type: "MemberExpression", object: expression, property, computed: true, optional: false };
      } else if (this.isPunct("(")) {
        expression = { type: "CallExpression", callee: expression, arguments: this.parseCallArguments(), optional: false };
      } else {
        break;
      }
    }
    return expression;
  }

  private parseCallArguments(): Array<ExpressionNode | SpreadElement> {
    this.expectPunct("(");
    const args: Array<ExpressionNode | SpreadElement> = [];
    while (!this.isPunct(")")) {
      args.push(this.matchPunct("...")
        ? { type: "SpreadElement", argument: this.parseAssignment() }
        : this.parseAssignment());
      if (!this.matchPunct(",")) break;
    }
    this.expectPunct(")");
    return args;
  }

  private parsePrimary(): ExpressionNode {
    const token = this.peek();
    if (token.kind === "number") { this.next(); return { type: "Literal", value: Number(token.value) }; }
    if (token.kind === "string") { this.next(); return { type: "Literal", value: token.value }; }
    if (token.kind === "template") {
      this.next();
      const quasis: string[] = [];
      const expressions: ExpressionNode[] = [];
      let text = "";
      for (const part of token.parts ?? []) {
        if (part.type === "text") text += part.value;
        else {
          quasis.push(text);
          text = "";
          expressions.push(parseExpression(part.source));
        }
      }
      quasis.push(text);
      return { type: "TemplateLiteral", quasis, expressions };
    }
    if (token.kind === "identifier") {
      const name = token.value;
      if (name === "true" || name === "false") { this.next(); return { type: "Literal", value: name === "true" }; }
      if (name === "null") { this.next(); return { type: "Literal", value: null }; }
      if (name === "undefined") { this.next(); return { type: "Literal", value: undefined }; }
      if (UNSUPPORTED_KEYWORDS.has(name)) throw new Error(`unsupported syntax '${name}'`);
      this.next();
      return { type: "Identifier", name };
    }
    if (this.matchPunct("(")) {
      const expression = this.parseAssignment();
      this.expectPunct(")");
      return expression;
    }
    if (this.matchPunct("[")) {
      const elements: Array<ExpressionNode | null | SpreadElement> = [];
      while (!this.isPunct("]")) {
        if (this.matchPunct(",")) { elements.push(null); continue; }
        elements.push(this.matchPunct("...")
          ? { type: "SpreadElement", argument: this.parseAssignment() }
          : this.parseAssignment());
        if (!this.matchPunct(",")) break;
      }
      this.expectPunct("]");
      return { type: "ArrayExpression", elements };
    }
    if (this.matchPunct("{")) return this.parseObjectLiteral();
    throw new Error(`unexpected token '${token.value}'`);
  }

  private parseObjectLiteral(): ExpressionNode {
    const properties: ObjectProperty[] = [];
    while (!this.isPunct("}")) {
      if (this.matchPunct("...")) {
        properties.push({ type: "SpreadProperty", value: this.parseAssignment() });
      } else if (this.matchPunct("[")) {
        const keyNode = this.parseAssignment();
        this.expectPunct("]");
        this.expectPunct(":");
        properties.push({ type: "Property", keyNode, value: this.parseAssignment() });
      } else {
        const keyToken = this.next();
        if (
          keyToken.kind !== "identifier" &&
          keyToken.kind !== "string" &&
          keyToken.kind !== "number"
        ) {
          throw new Error("expected property name");
        }
        const key = keyToken.value;
        if (FORBIDDEN_OBJECT_KEYS.has(key)) throw new Error(`forbidden property '${key}'`);
        if (this.matchPunct(":")) {
          properties.push({ type: "Property", key, value: this.parseAssignment() });
        } else if (this.isPunct("(")) {
          throw new Error("object methods are not supported");
        } else {
          if (
            keyToken.kind !== "identifier" ||
            UNSUPPORTED_KEYWORDS.has(key) ||
            FORBIDDEN_OBJECT_KEYS.has(key)
          ) {
            throw new Error("invalid shorthand property");
          }
          properties.push({ type: "Property", key, value: { type: "Identifier", name: key } });
        }
      }
      if (!this.matchPunct(",")) break;
    }
    this.expectPunct("}");
    return { type: "ObjectExpression", properties };
  }
}

export function parseExpression(source: string): ExpressionNode {
  if (typeof source !== "string") throw new Error("expression must be a string");
  return new Parser(tokenize(source)).parseExpressionOnly();
}

export function parseCodeBody(source: string): Statement[] {
  if (typeof source !== "string") throw new Error("code must be a string");
  return new Parser(tokenize(source)).parseProgram();
}
