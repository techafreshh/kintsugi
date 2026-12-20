/**
 * Safe expression runtime values (issue #99): internal callable/input markers,
 * JSON-cloned scope data, forbidden identifier/key sets, coercion helpers, and
 * step/deadline tick accounting. Pure module with no host bindings.
 */
export type UnknownRecord = Record<string, unknown>;

export interface ExpressionEvaluationOptions {
  scope?: UnknownRecord;
  items?: unknown[];
  deadlineAt?: number;
  maxSteps?: number;
  signal?: AbortSignal;
}

export interface EvalContext {
  deadlineAt: number;
  maxSteps: number;
  steps: number;
  signal?: AbortSignal;
}

export const DEFAULT_MAX_STEPS = 100_000;
export const MAX_STRING_LENGTH = 1_000_000;

export const DANGEROUS_KEYS = new Set(["__proto__", "prototype", "constructor"]);

export const DENIED_IDENTIFIERS = new Set([
  "__proto__", "prototype", "constructor", "process", "require", "globalThis",
  "global", "module", "exports", "Function", "eval", "fetch", "Buffer",
  "setTimeout", "setInterval", "setImmediate", "clearTimeout", "clearInterval",
  "clearImmediate", "queueMicrotask", "WebSocket", "XMLHttpRequest", "Deno",
  "Bun", "Proxy", "Reflect", "RegExp", "WebAssembly", "Atomics", "SharedArrayBuffer",
  "WeakRef", "FinalizationRegistry", "arguments", "this", "super", "import",
]);

export class SafeCallable {
  #handler: (args: unknown[], ctx: EvalContext) => unknown;

  constructor(
    readonly label: string,
    handler: (args: unknown[], ctx: EvalContext) => unknown,
  ) {
    this.#handler = handler;
  }

  invoke(args: unknown[], ctx: EvalContext): unknown {
    tick(ctx);
    return this.#handler(args, ctx);
  }
}

export class SafeInput {
  constructor(readonly items: unknown[]) {}
}

export function fail(message: string): never {
  throw new Error(message);
}

export function tick(ctx: EvalContext): void {
  ctx.steps += 1;
  if (ctx.steps > ctx.maxSteps) fail("expression step limit exceeded");
  if (ctx.signal?.aborted === true) fail("execution aborted");
  if ((ctx.steps === 1 || (ctx.steps & 63) === 0) && Date.now() > ctx.deadlineAt) {
    fail("expression deadline exceeded");
  }
}

export function concatBounded(parts: readonly string[]): string {
  let total = 0;
  for (const part of parts) {
    total += part.length;
    if (total > MAX_STRING_LENGTH) fail("string length limit exceeded");
  }
  return parts.join("");
}

export function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function cloneData(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "function") fail("functions are not allowed in scope");
  if (typeof value !== "object") return value;
  if (value instanceof SafeCallable || value instanceof SafeInput) return value;
  if (value instanceof Date) return new Date(value.getTime());
  if (seen.has(value)) fail("circular scope data");
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map((entry) => cloneData(entry, seen));
    const copy: UnknownRecord = {};
    for (const [key, entry] of Object.entries(value as UnknownRecord)) {
      if (DANGEROUS_KEYS.has(key)) continue;
      copy[key] = cloneData(entry, seen);
    }
    return copy;
  } finally {
    seen.delete(value);
  }
}

export function toStringValue(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toString();
  if (Array.isArray(value)) {
    let output = "";
    for (let index = 0; index < value.length; index += 1) {
      if (index > 0) output += ",";
      const entry = value[index];
      const part = entry === null || entry === undefined ? "" : toStringValue(entry);
      if (output.length + part.length > MAX_STRING_LENGTH) {
        fail("string length limit exceeded");
      }
      output += part;
    }
    return output;
  }
  return "[object Object]";
}

export function toNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string") return value.trim() === "" ? 0 : Number(value);
  if (value === null) return 0;
  if (value === undefined) return Number.NaN;
  if (value instanceof Date) return value.getTime();
  return Number.NaN;
}

export function toPropertyKey(value: unknown): string {
  if (typeof value === "string") return value;
  if (
    typeof value === "number" ||
    typeof value === "boolean" ||
    value === null ||
    value === undefined
  ) {
    return String(value);
  }
  if (value instanceof Date) return String(value.getTime());
  return fail("property key must be a primitive");
}

export function assertMemberKey(key: string): void {
  if (DANGEROUS_KEYS.has(key)) fail(`forbidden property '${key}'`);
}

export function looseEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if ((left === null && right === undefined) || (left === undefined && right === null)) {
    return true;
  }
  if (typeof left === "boolean") return looseEqual(toNumber(left), right);
  if (typeof right === "boolean") return looseEqual(left, toNumber(right));
  if (
    (typeof left === "number" && typeof right === "string") ||
    (typeof left === "string" && typeof right === "number")
  ) {
    return toNumber(left) === toNumber(right);
  }
  return false;
}

export function compare(left: unknown, right: unknown, operator: string): boolean {
  if (typeof left === "string" && typeof right === "string") {
    if (operator === "<") return left < right;
    if (operator === "<=") return left <= right;
    if (operator === ">") return left > right;
    return left >= right;
  }
  const first = toNumber(left);
  const second = toNumber(right);
  if (operator === "<") return first < second;
  if (operator === "<=") return first <= second;
  if (operator === ">") return first > second;
  return first >= second;
}

export function inferTypeof(value: unknown): string {
  if (value === null) return "object";
  if (value instanceof SafeCallable) return "function";
  if (value instanceof Date) return "object";
  if (Array.isArray(value)) return "object";
  return typeof value;
}

export function makeContext(options: ExpressionEvaluationOptions): EvalContext {
  const deadline = options.deadlineAt;
  return {
    deadlineAt:
      typeof deadline === "number" && Number.isFinite(deadline)
        ? deadline
        : Number.POSITIVE_INFINITY,
    maxSteps:
      typeof options.maxSteps === "number" && options.maxSteps > 0
        ? Math.floor(options.maxSteps)
        : DEFAULT_MAX_STEPS,
    steps: 0,
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  };
}
