/**
 * Safe expression/Code evaluator (issue #99): interprets the parsed AST over
 * JSON-cloned data with allowlisted builtins/methods, denied prototype/process
 * keys, and step/deadline limits. Never evaluates JavaScript in the host.
 */
import { BUILTINS } from "./expression-builtins.js";
import { getMember } from "./expression-methods.js";
import { parseCodeBody, parseExpression } from "./expression-parse.js";
import type { ExpressionNode, Statement } from "./expression-lexer.js";
import {
  cloneData,
  compare,
  concatBounded,
  DANGEROUS_KEYS,
  DENIED_IDENTIFIERS,
  fail,
  inferTypeof,
  isRecord,
  looseEqual,
  makeContext,
  MAX_STRING_LENGTH,
  SafeCallable,
  SafeInput,
  tick,
  toNumber,
  toPropertyKey,
  toStringValue,
  type EvalContext,
  type ExpressionEvaluationOptions,
} from "./expression-runtime.js";

export type { ExpressionEvaluationOptions } from "./expression-runtime.js";

interface Env {
  vars: Map<string, unknown>;
  parent: Env | null;
}

function childEnv(parent: Env | null): Env {
  return { vars: new Map(), parent };
}

function lookupEnv(env: Env | null, name: string): { found: boolean; value?: unknown } {
  for (let current = env; current !== null; current = current.parent) {
    if (current.vars.has(name)) return { found: true, value: current.vars.get(name) };
  }
  return { found: false };
}

function resolveIdentifier(env: Env, name: string): unknown {
  if (DANGEROUS_KEYS.has(name) || DENIED_IDENTIFIERS.has(name)) {
    fail(`forbidden identifier '${name}'`);
  }
  const found = lookupEnv(env, name);
  if (found.found) return found.value;
  if (Object.hasOwn(BUILTINS, name)) return BUILTINS[name];
  return undefined;
}

function applyBinary(operator: string, left: unknown, right: unknown): unknown {
  switch (operator) {
    case "+":
      if (typeof left === "string" || typeof right === "string") {
        const first = toStringValue(left);
        const second = toStringValue(right);
        if (first.length + second.length > MAX_STRING_LENGTH) {
          fail("string length limit exceeded");
        }
        return first + second;
      }
      return toNumber(left) + toNumber(right);
    case "-": return toNumber(left) - toNumber(right);
    case "*": return toNumber(left) * toNumber(right);
    case "/": return toNumber(left) / toNumber(right);
    case "%": return toNumber(left) % toNumber(right);
    case "**": return toNumber(left) ** toNumber(right);
    case "==": return looseEqual(left, right);
    case "!=": return !looseEqual(left, right);
    case "===": return left === right;
    case "!==": return left !== right;
    case "<":
    case "<=":
    case ">":
    case ">=":
      return compare(left, right, operator);
    case "<<": return toNumber(left) << toNumber(right);
    case ">>": return toNumber(left) >> toNumber(right);
    case ">>>": return toNumber(left) >>> toNumber(right);
    case "&": return toNumber(left) & toNumber(right);
    case "|": return toNumber(left) | toNumber(right);
    case "^": return toNumber(left) ^ toNumber(right);
    default: return fail(`unsupported operator '${operator}'`);
  }
}

function memberKey(
  member: Extract<ExpressionNode, { type: "MemberExpression" }>,
  env: Env,
  ctx: EvalContext,
): string {
  if (member.computed) return toPropertyKey(evalNode(member.property, env, ctx));
  return toPropertyKey(
    member.property.type === "Literal" ? member.property.value : evalNode(member.property, env, ctx),
  );
}

function evalArguments(
  args: Array<ExpressionNode | { type: "SpreadElement"; argument: ExpressionNode }>,
  env: Env,
  ctx: EvalContext,
): unknown[] {
  const output: unknown[] = [];
  for (const arg of args) {
    tick(ctx);
    if (arg.type === "SpreadElement") {
      const value = evalNode(arg.argument, env, ctx);
      if (Array.isArray(value)) output.push(...value);
      else if (typeof value === "string") output.push(...value);
      else fail("spread argument must be iterable");
    } else {
      output.push(evalNode(arg, env, ctx));
    }
  }
  return output;
}

function evalNode(node: ExpressionNode, env: Env, ctx: EvalContext): unknown {
  tick(ctx);
  switch (node.type) {
    case "Literal":
      return node.value;
    case "Identifier":
      return resolveIdentifier(env, node.name);
    case "TemplateLiteral": {
      const parts: string[] = [];
      for (let index = 0; index < node.quasis.length; index += 1) {
        parts.push(node.quasis[index] ?? "");
        if (index < node.expressions.length) {
          parts.push(
            toStringValue(evalNode(node.expressions[index] as ExpressionNode, env, ctx)),
          );
        }
      }
      return concatBounded(parts);
    }
    case "ArrayExpression": {
      const output: unknown[] = [];
      for (const element of node.elements) {
        if (element === null) output.push(undefined);
        else if (element.type === "SpreadElement") {
          const value = evalNode(element.argument, env, ctx);
          if (Array.isArray(value)) output.push(...value);
          else if (typeof value === "string") output.push(...value);
          else fail("spread value must be iterable");
        } else output.push(evalNode(element, env, ctx));
      }
      return output;
    }
    case "ObjectExpression": {
      const output: Record<string, unknown> = {};
      for (const property of node.properties) {
        if (property.type === "SpreadProperty") {
          const value = evalNode(property.value, env, ctx);
          if (Array.isArray(value)) {
            value.forEach((entry, index) => { output[String(index)] = entry; });
          } else if (isRecord(value)) {
            for (const [key, entry] of Object.entries(value)) {
              if (DANGEROUS_KEYS.has(key)) continue;
              output[key] = entry;
            }
          }
          continue;
        }
        const key = property.keyNode !== undefined
          ? toPropertyKey(evalNode(property.keyNode, env, ctx))
          : (property.key as string);
        if (DANGEROUS_KEYS.has(key)) fail(`forbidden property '${key}'`);
        output[key] = evalNode(property.value, env, ctx);
      }
      return output;
    }
    case "UnaryExpression": {
      if (node.operator === "typeof" && node.argument.type === "Identifier") {
        const name = node.argument.name;
        if (DANGEROUS_KEYS.has(name) || DENIED_IDENTIFIERS.has(name)) {
          fail(`forbidden identifier '${name}'`);
        }
        const found = lookupEnv(env, name);
        if (found.found) return inferTypeof(found.value);
        if (Object.hasOwn(BUILTINS, name)) return inferTypeof(BUILTINS[name]);
        return "undefined";
      }
      if (node.operator === "typeof") {
        return inferTypeof(evalNode(node.argument, env, ctx));
      }
      const value = evalNode(node.argument, env, ctx);
      switch (node.operator) {
        case "!": return !value;
        case "-": return -toNumber(value);
        case "+": return toNumber(value);
        case "~": return ~toNumber(value);
        case "void": return undefined;
        default: return fail(`unsupported unary operator '${node.operator}'`);
      }
    }
    case "BinaryExpression":
      if (node.operator === "&&") {
        const left = evalNode(node.left, env, ctx);
        return left ? evalNode(node.right, env, ctx) : left;
      }
      if (node.operator === "||") {
        const left = evalNode(node.left, env, ctx);
        return left ? left : evalNode(node.right, env, ctx);
      }
      if (node.operator === "??") {
        const left = evalNode(node.left, env, ctx);
        return left === null || left === undefined ? evalNode(node.right, env, ctx) : left;
      }
      return applyBinary(node.operator, evalNode(node.left, env, ctx), evalNode(node.right, env, ctx));
    case "ConditionalExpression":
      return evalNode(node.test, env, ctx)
        ? evalNode(node.consequent, env, ctx)
        : evalNode(node.alternate, env, ctx);
    case "MemberExpression": {
      const receiver = evalNode(node.object, env, ctx);
      if (node.optional && (receiver === null || receiver === undefined)) return undefined;
      return getMember(receiver, memberKey(node, env, ctx));
    }
    case "CallExpression": {
      if (node.callee.type === "MemberExpression") {
        const member = node.callee;
        const receiver = evalNode(member.object, env, ctx);
        if (
          (member.optional || node.optional) &&
          (receiver === null || receiver === undefined)
        ) {
          return undefined;
        }
        const key = memberKey(member, env, ctx);
        const callable = getMember(receiver, key);
        if (callable === null || callable === undefined) {
          if (node.optional) return undefined;
          fail(`method '${key}' is not callable`);
        }
        if (!(callable instanceof SafeCallable)) {
          if (node.optional) return undefined;
          fail(`method '${key}' is not callable`);
        }
        return callable.invoke(evalArguments(node.arguments, env, ctx), ctx);
      }
      const callable = evalNode(node.callee, env, ctx);
      if (callable === null || callable === undefined) {
        if (node.optional) return undefined;
        fail("value is not callable");
      }
      if (!(callable instanceof SafeCallable)) {
        if (node.optional) return undefined;
        fail("value is not callable");
      }
      return callable.invoke(evalArguments(node.arguments, env, ctx), ctx);
    }
    case "ArrowFunctionExpression":
      return new SafeCallable("arrow", (args, callCtx) => {
        const callEnv = childEnv(env);
        node.params.forEach((param, index) => callEnv.vars.set(param, args[index]));
        if (node.body.type === "BlockStatement") {
          const result = execStatements(node.body.body, callEnv, callCtx);
          return result.returned ? result.value : undefined;
        }
        return evalNode(node.body, callEnv, callCtx);
      });
    default:
      return fail("unsupported expression node");
  }
}

function execStatements(
  statements: Statement[],
  env: Env,
  ctx: EvalContext,
): { returned: boolean; value?: unknown } {
  for (const statement of statements) {
    tick(ctx);
    if (statement.type === "VariableDeclaration") {
      for (const declaration of statement.declarations) {
        const value = declaration.init === null ? undefined : evalNode(declaration.init, env, ctx);
        env.vars.set(declaration.id, value);
      }
    } else if (statement.type === "ReturnStatement") {
      return {
        returned: true,
        value: statement.argument === null ? undefined : evalNode(statement.argument, env, ctx),
      };
    } else if (statement.type === "ExpressionStatement") {
      evalNode(statement.expression, env, ctx);
    } else if (statement.type === "BlockStatement") {
      const result = execStatements(statement.body, childEnv(env), ctx);
      if (result.returned) return result;
    }
  }
  return { returned: false };
}

function makeEnv(options: ExpressionEvaluationOptions, ctx: EvalContext): Env {
  const root = childEnv(null);
  const clonedScope = cloneData(options.scope ?? {});
  if (isRecord(clonedScope)) {
    for (const [key, value] of Object.entries(clonedScope)) {
      if (DANGEROUS_KEYS.has(key)) continue;
      root.vars.set(key, value);
    }
  }
  const items = Array.isArray(options.items) ? (cloneData(options.items) as unknown[]) : [];
  root.vars.set("$input", new SafeInput(items));
  root.vars.set("$items", new SafeCallable("$items", () => cloneData(items)));
  tick(ctx);
  return root;
}

export function evaluateExpression(
  source: string,
  options: ExpressionEvaluationOptions = {},
): unknown {
  const ast = parseExpression(source);
  const ctx = makeContext(options);
  const env = makeEnv(options, ctx);
  return evalNode(ast, env, ctx);
}

export function evaluateCode(
  source: string,
  options: ExpressionEvaluationOptions = {},
): unknown {
  const statements = parseCodeBody(source);
  const ctx = makeContext(options);
  const env = makeEnv(options, ctx);
  return execStatements(statements, env, ctx).value;
}
