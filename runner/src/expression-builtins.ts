/**
 * Safe expression namespaces (issue #99): pure JSON/Math/Object/Array/
 * String/Number/Boolean/Date/URI builtins over cloned data, with no host
 * functions, prototypes, or module access exposed.
 */
import {
  assertMemberKey,
  cloneData,
  fail,
  isRecord,
  SafeCallable,
  SafeInput,
  tick,
  toNumber,
  toStringValue,
  type EvalContext,
  type UnknownRecord,
} from "./expression-runtime.js";

function callable(
  label: string,
  handler: (args: unknown[], ctx: EvalContext) => unknown,
): SafeCallable {
  return new SafeCallable(label, handler);
}

function plainRecord(value: unknown, label: string): UnknownRecord {
  if (!isRecord(value) || value instanceof SafeCallable || value instanceof SafeInput) {
    fail(`${label} expects an object`);
  }
  return value;
}

function createBuiltins(): UnknownRecord {
  const stringCallable = callable("String", (args, ctx) => {
    tick(ctx);
    return args.length === 0 ? "" : toStringValue(args[0]);
  });
  const numberCallable = callable("Number", (args, ctx) => {
    tick(ctx);
    return args.length === 0 ? 0 : toNumber(args[0]);
  });
  const booleanCallable = callable("Boolean", (args, ctx) => {
    tick(ctx);
    return Boolean(args[0]);
  });
  const json: UnknownRecord = {
    parse: callable("JSON.parse", (args, ctx) => {
      tick(ctx);
      if (typeof args[0] !== "string") fail("JSON.parse expects a string");
      try {
        return cloneData(JSON.parse(args[0]));
      } catch (error) {
        return fail(error instanceof Error ? error.message : "JSON parse failed");
      }
    }),
    stringify: callable("JSON.stringify", (args, ctx) => {
      tick(ctx);
      const space = typeof args[2] === "number" || typeof args[2] === "string" ? args[2] : undefined;
      try {
        return JSON.stringify(args[0], (key, entry) => {
          if (key === "__proto__" || key === "prototype" || key === "constructor") return undefined;
          if (entry instanceof SafeCallable || entry instanceof SafeInput) {
            fail("values are not JSON serializable");
          }
          return entry;
        }, space);
      } catch (error) {
        return fail(error instanceof Error ? error.message : "JSON stringify failed");
      }
    }),
  };
  const math: UnknownRecord = {
    PI: Math.PI, E: Math.E, LN2: Math.LN2, LN10: Math.LN10, SQRT2: Math.SQRT2,
    abs: callable("Math.abs", (args) => Math.abs(toNumber(args[0]))),
    ceil: callable("Math.ceil", (args) => Math.ceil(toNumber(args[0]))),
    floor: callable("Math.floor", (args) => Math.floor(toNumber(args[0]))),
    round: callable("Math.round", (args) => Math.round(toNumber(args[0]))),
    trunc: callable("Math.trunc", (args) => Math.trunc(toNumber(args[0]))),
    sign: callable("Math.sign", (args) => Math.sign(toNumber(args[0]))),
    sqrt: callable("Math.sqrt", (args) => Math.sqrt(toNumber(args[0]))),
    pow: callable("Math.pow", (args) => Math.pow(toNumber(args[0]), toNumber(args[1]))),
    min: callable("Math.min", (args) => Math.min(...args.map(toNumber))),
    max: callable("Math.max", (args) => Math.max(...args.map(toNumber))),
    log: callable("Math.log", (args) => Math.log(toNumber(args[0]))),
    log2: callable("Math.log2", (args) => Math.log2(toNumber(args[0]))),
    log10: callable("Math.log10", (args) => Math.log10(toNumber(args[0]))),
    exp: callable("Math.exp", (args) => Math.exp(toNumber(args[0]))),
    sin: callable("Math.sin", (args) => Math.sin(toNumber(args[0]))),
    cos: callable("Math.cos", (args) => Math.cos(toNumber(args[0]))),
    tan: callable("Math.tan", (args) => Math.tan(toNumber(args[0]))),
  };
  const object: UnknownRecord = {
    keys: callable("Object.keys", (args) =>
      Object.keys(plainRecord(args[0], "Object.keys")),
    ),
    values: callable("Object.values", (args) =>
      Object.values(plainRecord(args[0], "Object.values")),
    ),
    entries: callable("Object.entries", (args) =>
      Object.entries(plainRecord(args[0], "Object.entries")).map(([key, value]) => [key, value]),
    ),
    fromEntries: callable("Object.fromEntries", (args) => {
      if (!Array.isArray(args[0])) fail("Object.fromEntries expects an array");
      const result: UnknownRecord = {};
      for (const entry of args[0]) {
        if (!Array.isArray(entry)) fail("Object.fromEntries expects entry pairs");
        const key = toStringValue(entry[0]);
        assertMemberKey(key);
        result[key] = entry[1];
      }
      return result;
    }),
    hasOwn: callable("Object.hasOwn", (args) => {
      const record = args[0];
      if (!isRecord(record) || record instanceof SafeCallable || record instanceof SafeInput) {
        return false;
      }
      return Object.hasOwn(record, toStringValue(args[1]));
    }),
  };
  const array: UnknownRecord = {
    isArray: callable("Array.isArray", (args) => Array.isArray(args[0])),
    of: callable("Array.of", (args) => [...args]),
    from: callable("Array.from", (args, ctx) => {
      const source = args[0];
      const list = Array.isArray(source)
        ? [...source]
        : typeof source === "string"
          ? [...source]
          : fail("Array.from expects an array or string");
      const callback = args[1];
      if (callback === undefined) return list;
      if (!(callback instanceof SafeCallable)) fail("callback must be a function");
      return list.map((entry, index) => {
        tick(ctx);
        return callback.invoke([entry, index], ctx);
      });
    }),
  };
  const date: UnknownRecord = {
    now: callable("Date.now", () => Date.now()),
    parse: callable("Date.parse", (args) => Date.parse(toStringValue(args[0]))),
    UTC: callable("Date.UTC", (args) => (Date.UTC as unknown as (...values: number[]) => number)(...args.map(toNumber))),
  };
  const dateCallable = callable("Date", (args, ctx) => {
    tick(ctx);
    return new Date(args[0] === undefined ? Date.now() : toStringValue(args[0]));
  });
  const consoleLike: UnknownRecord = {
    log: callable("console.log", () => undefined),
    warn: callable("console.warn", () => undefined),
    error: callable("console.error", () => undefined),
  };
  return {
    JSON: json,
    Math: math,
    Object: object,
    Array: array,
    String: Object.assign(stringCallable, {
      fromCharCode: callable("String.fromCharCode", (args) =>
        String.fromCharCode(...args.map(toNumber)),
      ),
    }),
    Number: Object.assign(numberCallable, {
      isFinite: callable("Number.isFinite", (args) => Number.isFinite(args[0])),
      isInteger: callable("Number.isInteger", (args) => Number.isInteger(args[0])),
      isNaN: callable("Number.isNaN", (args) => Number.isNaN(args[0])),
      parseFloat: callable("Number.parseFloat", (args) => Number.parseFloat(toStringValue(args[0]))),
      parseInt: callable("Number.parseInt", (args) =>
        Number.parseInt(toStringValue(args[0]), args[1] === undefined ? undefined : toNumber(args[1])),
      ),
      MAX_SAFE_INTEGER: Number.MAX_SAFE_INTEGER,
      MIN_SAFE_INTEGER: Number.MIN_SAFE_INTEGER,
      MAX_VALUE: Number.MAX_VALUE,
      MIN_VALUE: Number.MIN_VALUE,
      EPSILON: Number.EPSILON,
      NaN: Number.NaN,
      POSITIVE_INFINITY: Number.POSITIVE_INFINITY,
      NEGATIVE_INFINITY: Number.NEGATIVE_INFINITY,
    }),
    Boolean: booleanCallable,
    Date: Object.assign(dateCallable, date),
    console: consoleLike,
    parseInt: callable("parseInt", (args) =>
      Number.parseInt(toStringValue(args[0]), args[1] === undefined ? undefined : toNumber(args[1])),
    ),
    parseFloat: callable("parseFloat", (args) => Number.parseFloat(toStringValue(args[0]))),
    isNaN: callable("isNaN", (args) => Number.isNaN(toNumber(args[0]))),
    isFinite: callable("isFinite", (args) => Number.isFinite(toNumber(args[0]))),
    encodeURIComponent: callable("encodeURIComponent", (args) => encodeURIComponent(toStringValue(args[0]))),
    decodeURIComponent: callable("decodeURIComponent", (args) => {
      try {
        return decodeURIComponent(toStringValue(args[0]));
      } catch {
        return fail("invalid URI component");
      }
    }),
    encodeURI: callable("encodeURI", (args) => encodeURI(toStringValue(args[0]))),
    decodeURI: callable("decodeURI", (args) => {
      try {
        return decodeURI(toStringValue(args[0]));
      } catch {
        return fail("invalid URI");
      }
    }),
  };
}

export const BUILTINS: UnknownRecord = createBuiltins();
