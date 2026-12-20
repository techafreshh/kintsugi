/**
 * Safe expression member/method dispatch (issue #99): allowlisted
 * string/array/number/date/input methods over cloned data; prototypes and
 * host functions are never exposed.
 */
import {
  assertMemberKey,
  MAX_STRING_LENGTH,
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

const STRING_METHODS = new Set([
  "includes", "startsWith", "endsWith", "indexOf", "lastIndexOf", "slice",
  "substring", "substr", "toLowerCase", "toUpperCase", "trim", "trimStart",
  "trimEnd", "split", "replace", "replaceAll", "repeat", "padStart", "padEnd",
  "charAt", "charCodeAt", "concat", "at", "toString",
]);
const ARRAY_METHODS = new Set([
  "map", "filter", "find", "findIndex", "some", "every", "reduce",
  "reduceRight", "forEach", "join", "includes", "indexOf", "lastIndexOf",
  "slice", "concat", "flat", "flatMap", "at",
]);
const NUMBER_METHODS = new Set(["toFixed", "toExponential", "toPrecision", "toString"]);
const DATE_METHODS = new Set([
  "getTime", "toISOString", "toUTCString", "toDateString", "toJSON",
  "getFullYear", "getMonth", "getDate", "getDay", "getHours", "getMinutes",
  "getSeconds", "getMilliseconds", "getUTCFullYear", "getUTCMonth", "getUTCDate",
  "getUTCHours", "getUTCMinutes", "getUTCSeconds",
]);
function repeatBounded(receiver: string, countInput: unknown): string {
  const count = Math.trunc(toNumber(countInput));
  if (!Number.isFinite(count)) {
    if (count > 0) fail("string length limit exceeded");
    return "";
  }
  const safeCount = Math.max(0, count);
  if (receiver.length === 0 || safeCount === 0) return "";
  if (safeCount > Math.floor(MAX_STRING_LENGTH / receiver.length)) {
    fail("string length limit exceeded");
  }
  return receiver.repeat(safeCount);
}

function padBounded(
  receiver: string,
  targetInput: unknown,
  fillInput: unknown,
  start: boolean,
): string {
  const target = Math.trunc(toNumber(targetInput));
  if (!Number.isFinite(target)) {
    if (target > 0) fail("string length limit exceeded");
    return receiver;
  }
  if (target <= receiver.length) return receiver;
  if (target > MAX_STRING_LENGTH) fail("string length limit exceeded");
  const fill = fillInput === undefined ? " " : toStringValue(fillInput);
  if (fill === "") return receiver;
  const result = start ? receiver.padStart(target, fill) : receiver.padEnd(target, fill);
  if (result.length > MAX_STRING_LENGTH) fail("string length limit exceeded");
  return result;
}

function countNonOverlapping(haystack: string, needle: string): number {
  let count = 0;
  let index = 0;
  while (index <= haystack.length - needle.length) {
    const found = haystack.indexOf(needle, index);
    if (found < 0) break;
    count += 1;
    index = found + needle.length;
  }
  return count;
}

function replacementUpperBound(
  replacement: string,
  matchedLength: number,
  receiverLength: number,
): number {
  let total = 0;
  for (let index = 0; index < replacement.length; index += 1) {
    const char = replacement[index];
    if (char !== "$" || index + 1 >= replacement.length) {
      total += 1;
      continue;
    }
    const next = replacement[index + 1];
    if (next === "$") {
      total += 1;
      index += 1;
    } else if (next === "&") {
      total += matchedLength;
      index += 1;
    } else if (next === "`" || next === "'") {
      total += receiverLength;
      index += 1;
    } else {
      total += 1;
    }
    if (total > MAX_STRING_LENGTH) return total;
  }
  return total;
}

function replaceBounded(
  receiver: string,
  search: string,
  replacement: string,
  all: boolean,
): string {
  const count =
    search === ""
      ? all
        ? receiver.length + 1
        : 1
      : all
        ? countNonOverlapping(receiver, search)
        : receiver.includes(search)
          ? 1
          : 0;
  if (count > 0) {
    const expansion = replacementUpperBound(
      replacement,
      search.length,
      receiver.length,
    );
    const upper =
      receiver.length - count * search.length + count * expansion;
    if (upper > MAX_STRING_LENGTH) fail("string length limit exceeded");
  }
  return all ? receiver.replaceAll(search, replacement) : receiver.replace(search, replacement);
}

function boundMethod(receiver: unknown, key: string): SafeCallable {
  return new SafeCallable(key, (args, ctx) => invokeMethod(receiver, key, args, ctx));
}

function callbackAt(args: unknown[], index: number): SafeCallable {
  const callback = args[index];
  if (!(callback instanceof SafeCallable)) fail("callback must be a function");
  return callback;
}

function arrayAt(list: unknown[], index: number): unknown {
  const resolved = index < 0 ? list.length + index : index;
  return resolved < 0 || resolved >= list.length ? undefined : list[resolved];
}

export function getMember(receiver: unknown, key: string): unknown {
  assertMemberKey(key);
  if (receiver === null || receiver === undefined) {
    fail(`cannot read property '${key}' of ${String(receiver)}`);
  }
  if (receiver instanceof SafeInput) {
    if (key === "item") return cloneData(receiver.items[0]);
    if (key === "all" || key === "first" || key === "last") return boundMethod(receiver, key);
    return undefined;
  }
  if (receiver instanceof SafeCallable) {
    return Object.hasOwn(receiver, key)
      ? (receiver as unknown as UnknownRecord)[key]
      : undefined;
  }
  if (receiver instanceof Date) {
    return DATE_METHODS.has(key) ? boundMethod(receiver, key) : undefined;
  }
  if (typeof receiver === "string") {
    if (key === "length") return receiver.length;
    return STRING_METHODS.has(key) ? boundMethod(receiver, key) : undefined;
  }
  if (typeof receiver === "number") {
    return NUMBER_METHODS.has(key) ? boundMethod(receiver, key) : undefined;
  }
  if (typeof receiver === "boolean") {
    return key === "toString" ? boundMethod(receiver, key) : undefined;
  }
  if (Array.isArray(receiver)) {
    if (key === "length") return receiver.length;
    if (/^(?:0|[1-9]\d*)$/.test(key)) {
      const index = Number(key);
      return index < receiver.length ? receiver[index] : undefined;
    }
    return ARRAY_METHODS.has(key) ? boundMethod(receiver, key) : undefined;
  }
  if (isRecord(receiver)) {
    return Object.hasOwn(receiver, key) ? receiver[key] : undefined;
  }
  return undefined;
}

function invokeArrayMethod(
  receiver: unknown[],
  key: string,
  args: unknown[],
  ctx: EvalContext,
): unknown {
  switch (key) {
    case "map": {
      const callback = callbackAt(args, 0);
      return receiver.map((entry, index) => {
        tick(ctx);
        return callback.invoke([entry, index, receiver], ctx);
      });
    }
    case "filter": {
      const callback = callbackAt(args, 0);
      return receiver.filter((entry, index) => {
        tick(ctx);
        return Boolean(callback.invoke([entry, index, receiver], ctx));
      });
    }
    case "find":
    case "findIndex": {
      const callback = callbackAt(args, 0);
      for (let index = 0; index < receiver.length; index += 1) {
        tick(ctx);
        if (callback.invoke([receiver[index], index, receiver], ctx)) {
          return key === "find" ? receiver[index] : index;
        }
      }
      return key === "find" ? undefined : -1;
    }
    case "some":
    case "every": {
      const callback = callbackAt(args, 0);
      for (let index = 0; index < receiver.length; index += 1) {
        tick(ctx);
        const matched = Boolean(callback.invoke([receiver[index], index, receiver], ctx));
        if (key === "some" && matched) return true;
        if (key === "every" && !matched) return false;
      }
      return key === "every";
    }
    case "forEach": {
      const callback = callbackAt(args, 0);
      for (let index = 0; index < receiver.length; index += 1) {
        tick(ctx);
        callback.invoke([receiver[index], index, receiver], ctx);
      }
      return undefined;
    }
    case "reduce":
    case "reduceRight": {
      const callback = callbackAt(args, 0);
      const indexes = receiver.map((_, index) =>
        key === "reduceRight" ? receiver.length - 1 - index : index,
      );
      let accumulator: unknown;
      let start = 0;
      if (args.length > 1) accumulator = args[1];
      else {
        if (receiver.length === 0) fail("reduce of empty array with no initial value");
        accumulator = receiver[indexes[0] as number];
        start = 1;
      }
      for (let step = start; step < indexes.length; step += 1) {
        const index = indexes[step] as number;
        tick(ctx);
        accumulator = callback.invoke([accumulator, receiver[index], index, receiver], ctx);
      }
      return accumulator;
    }
    case "join": {
      const separator = args[0] === undefined ? "," : toStringValue(args[0]);
      const pieces = receiver.map((entry) =>
        entry === null || entry === undefined ? "" : toStringValue(entry),
      );
      let total = Math.max(0, pieces.length - 1) * separator.length;
      for (const piece of pieces) total += piece.length;
      if (total > MAX_STRING_LENGTH) fail("string length limit exceeded");
      return pieces.join(separator);
    }
    case "includes": return receiver.includes(args[0]);
    case "indexOf": return receiver.indexOf(args[0]);
    case "lastIndexOf": return receiver.lastIndexOf(args[0]);
    case "slice": {
      const start = args[0] === undefined ? 0 : Math.trunc(toNumber(args[0]));
      const end = args[1] === undefined ? receiver.length : Math.trunc(toNumber(args[1]));
      return receiver.slice(start, end);
    }
    case "concat": {
      const output = [...receiver];
      for (const entry of args) {
        if (Array.isArray(entry)) output.push(...entry);
        else output.push(entry);
      }
      return output;
    }
    case "flat":
      return receiver.flat(args[0] === undefined ? 1 : Math.max(0, Math.trunc(toNumber(args[0]))));
    case "flatMap": {
      const callback = callbackAt(args, 0);
      const output: unknown[] = [];
      for (let index = 0; index < receiver.length; index += 1) {
        tick(ctx);
        const value = callback.invoke([receiver[index], index, receiver], ctx);
        if (Array.isArray(value)) output.push(...value);
        else output.push(value);
      }
      return output;
    }
    case "at": return arrayAt(receiver, Math.trunc(toNumber(args[0])));
    default: return fail(`unsupported array method '${key}'`);
  }
}

function invokeStringMethod(receiver: string, key: string, args: unknown[]): unknown {
  const first = args[0];
  switch (key) {
    case "includes": return receiver.includes(toStringValue(first));
    case "startsWith": return receiver.startsWith(toStringValue(first), args[1] === undefined ? 0 : toNumber(args[1]));
    case "endsWith": return receiver.endsWith(toStringValue(first), args[1] === undefined ? receiver.length : toNumber(args[1]));
    case "indexOf": return receiver.indexOf(toStringValue(first), args[1] === undefined ? 0 : toNumber(args[1]));
    case "lastIndexOf": return receiver.lastIndexOf(toStringValue(first));
    case "slice": return receiver.slice(args[0] === undefined ? 0 : toNumber(args[0]), args[1] === undefined ? undefined : toNumber(args[1]));
    case "substring": return receiver.substring(args[0] === undefined ? 0 : toNumber(args[0]), args[1] === undefined ? undefined : toNumber(args[1]));
    case "substr": return receiver.substr(args[0] === undefined ? 0 : toNumber(args[0]), args[1] === undefined ? undefined : toNumber(args[1]));
    case "toLowerCase": return receiver.toLowerCase();
    case "toUpperCase": return receiver.toUpperCase();
    case "trim": return receiver.trim();
    case "trimStart": return receiver.trimStart();
    case "trimEnd": return receiver.trimEnd();
    case "split": return receiver.split(toStringValue(first), args[1] === undefined ? undefined : toNumber(args[1]));
    case "replace":
      return replaceBounded(receiver, toStringValue(first), toStringValue(args[1]), false);
    case "replaceAll":
      return replaceBounded(receiver, toStringValue(first), toStringValue(args[1]), true);
    case "repeat": return repeatBounded(receiver, first);
    case "padStart": return padBounded(receiver, first, args[1], true);
    case "padEnd": return padBounded(receiver, first, args[1], false);
    case "charAt": return receiver.charAt(args[0] === undefined ? 0 : toNumber(args[0]));
    case "charCodeAt": return receiver.charCodeAt(args[0] === undefined ? 0 : toNumber(args[0]));
    case "concat": {
      const parts = args.map(toStringValue);
      let total = receiver.length;
      for (const part of parts) {
        total += part.length;
        if (total > MAX_STRING_LENGTH) fail("string length limit exceeded");
      }
      return receiver.concat(...parts);
    }
    case "at": return receiver.at(Math.trunc(toNumber(first)));
    case "toString": return receiver;
    default: return fail(`unsupported string method '${key}'`);
  }
}

function invokeMethod(
  receiver: unknown,
  key: string,
  args: unknown[],
  ctx: EvalContext,
): unknown {
  tick(ctx);
  if (receiver instanceof SafeInput) {
    if (key === "all") return cloneData(receiver.items);
    if (key === "first") return cloneData(receiver.items[0]);
    if (key === "last") return cloneData(receiver.items[receiver.items.length - 1]);
    return fail(`unsupported input method '${key}'`);
  }
  if (Array.isArray(receiver)) return invokeArrayMethod(receiver, key, args, ctx);
  if (typeof receiver === "string") return invokeStringMethod(receiver, key, args);
  if (typeof receiver === "number") {
    const numeric = args.map(toNumber);
    if (key === "toFixed") return receiver.toFixed(numeric[0] ?? 0);
    if (key === "toExponential") return receiver.toExponential(numeric[0]);
    if (key === "toPrecision") return receiver.toPrecision(numeric[0]);
    if (key === "toString") return receiver.toString(numeric[0]);
    return fail(`unsupported number method '${key}'`);
  }
  if (typeof receiver === "boolean") {
    if (key === "toString") return String(receiver);
    return fail(`unsupported boolean method '${key}'`);
  }
  if (receiver instanceof Date) {
    if (!DATE_METHODS.has(key)) fail(`unsupported date method '${key}'`);
    const method = (Date.prototype as unknown as UnknownRecord)[key];
    if (typeof method !== "function") fail(`unsupported date method '${key}'`);
    return (method as (...values: unknown[]) => unknown).apply(receiver, args.map(toNumber));
  }
  return fail(`unsupported method '${key}'`);
}
