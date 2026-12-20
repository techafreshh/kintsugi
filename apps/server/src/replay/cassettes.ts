/**
 * Recorded HTTP cassettes (issue #98): deterministic request keying by
 * method, URL, and SHA-256 body hash plus an indexed cassette lookup.
 * Pure domain module: no framework, SQL, or network imports.
 */
import { collectRecordedEntries } from "./cassette-extract.js";
import {
  explicitHash,
  hashBody,
  hashRequestBody,
  isExchangeRecord,
  isRec,
  makeKey,
  normalizeMethod,
  parseCassetteKey,
  pick,
  pickText,
  pickUrl,
  urlOf,
  METHOD_KEYS,
  REQ_BODY_KEYS,
  URL_KEYS,
  type CassetteEntry,
  type MockHttpRequest,
  type NormalizedMockRequest,
  type RecordedHttpExchange,
  type Rec,
} from "./cassette-core.js";

export { hashBody, hashRequestBody };
export type { CassetteEntry, MockHttpRequest, NormalizedMockRequest, RecordedHttpExchange };

export interface MockRequestDescription {
  fields: NormalizedMockRequest;
  matchable: boolean;
}

/** Lenient request normalization shared by normalization and proxy miss paths. */
export function describeMockRequest(input: unknown): MockRequestDescription {
  let source: Rec | null = isRec(input) ? input : null;
  if (
    source !== null &&
    isRec(source.request) &&
    pickText(source, METHOD_KEYS) === null &&
    pickUrl(source, URL_KEYS) === ""
  ) {
    source = source.request;
  }
  const method = normalizeMethod(pick(source, METHOD_KEYS));
  const url = pickUrl(source, URL_KEYS);
  const explicit = explicitHash(source);
  const body = pick(source, ["body", ...REQ_BODY_KEYS, "payload"]);
  const bodyHash = explicit !== "" ? explicit : hashBody(body);
  return {
    matchable: method !== "" && url !== "",
    fields: {
      key: makeKey(method, url, bodyHash),
      method,
      url,
      bodyHash,
      body_hash: bodyHash,
      body,
    },
  };
}

export function normalizeMockRequest(input: unknown): NormalizedMockRequest | null {
  const { fields, matchable } = describeMockRequest(input);
  return matchable ? fields : null;
}

const isRequestContext = (value: unknown): value is Rec =>
  isRec(value) &&
  pickText(value, METHOD_KEYS) !== null &&
  pickUrl(value, URL_KEYS) !== "";

export function cassetteKey(request: unknown): string;
export function cassetteKey(method: unknown, url: unknown, body?: unknown, bodyHash?: unknown): string;
export function cassetteKey(first: unknown, second?: unknown, third?: unknown, fourth?: unknown): string {
  if (typeof first === "string" || second !== undefined) {
    const method = normalizeMethod(first);
    const url = urlOf(second);
    const explicitFourth = typeof fourth === "string" ? fourth.trim() : "";
    const hash =
      explicitFourth !== ""
        ? explicitFourth
        : isRequestContext(third) && explicitHash(third) !== ""
          ? explicitHash(third)
          : hashBody(third);
    return makeKey(method, url, hash);
  }
  return describeMockRequest(first).fields.key;
}
export const buildCassetteKey = cassetteKey;

export class Cassette {
  private readonly map = new Map<string, CassetteEntry>();

  constructor(entries: Iterable<CassetteEntry> = []) {
    for (const entry of entries) this.add(entry);
  }
  get entries(): CassetteEntry[] {
    return [...this.map.values()];
  }
  get size(): number {
    return this.map.size;
  }
  get length(): number {
    return this.map.size;
  }
  add(entry: CassetteEntry): void {
    if (!entry || typeof entry.key !== "string" || entry.key === "") return;
    this.map.set(entry.key, entry);
  }
  get(key: unknown): CassetteEntry | null {
    if (typeof key !== "string") return null;
    const trimmed = key.trim();
    const direct = this.map.get(trimmed);
    if (direct !== undefined) return direct;
    const parsed = parseCassetteKey(trimmed);
    return parsed === null ? null : this.map.get(makeKey(parsed.method, parsed.url, parsed.bodyHash)) ?? null;
  }
  has(key: unknown): boolean {
    return this.get(key) !== null;
  }
  keys(): string[] {
    return [...this.map.keys()];
  }
  match(request: unknown): CassetteEntry | null {
    const normalized = normalizeMockRequest(request);
    return normalized === null ? null : this.get(normalized.key);
  }
  lookup(requestOrMethod: unknown, url?: unknown, body?: unknown): CassetteEntry | null {
    if (typeof requestOrMethod === "string") {
      return this.get(cassetteKey(requestOrMethod, url, body));
    }
    return this.match(requestOrMethod);
  }
  toJSON(): CassetteEntry[] {
    return this.entries;
  }
  [Symbol.iterator](): Iterator<CassetteEntry> {
    return this.map.values();
  }
}

/** Builds a Cassette from recorded exchanges, wrappers, or execution runData. */
export function buildCassette(input?: unknown, workflow?: unknown): Cassette {
  return new Cassette(collectRecordedEntries(input, workflow));
}
export const createCassette = buildCassette;
export const buildCassetteFromRecorded = buildCassette;

/** Builds a Cassette from an n8n execution's recorded runData responses. */
export function buildCassetteFromExecution(execution: unknown, workflow?: unknown): Cassette {
  return buildCassette(execution, workflow);
}
export const createCassetteFromExecution = buildCassetteFromExecution;

function looksLikeCassetteSource(value: unknown): boolean {
  if (value instanceof Cassette || Array.isArray(value)) return true;
  if (!isRec(value)) return false;
  if (
    typeof value.match === "function" ||
    typeof value.lookup === "function" ||
    typeof value.get === "function"
  ) {
    return true;
  }
  if (isExchangeRecord(value)) return true;
  for (const key of ["cassette", "cassettes", "recorded", "responses", "entries", "exchanges"]) {
    if (Object.hasOwn(value, key)) return true;
  }
  const keys = Object.keys(value);
  return keys.length > 0 && keys.every((key) => parseCassetteKey(key) !== null);
}

/** Looks up a request against a Cassette or raw recorded exchange list. */
export function matchCassette(
  cassetteInput: unknown,
  requestInput: unknown,
  url?: unknown,
  body?: unknown,
): CassetteEntry | null {
  let cassetteSource = cassetteInput;
  let requestSource = requestInput;
  if (!looksLikeCassetteSource(cassetteSource) && looksLikeCassetteSource(requestSource)) {
    cassetteSource = requestInput;
    requestSource = cassetteInput;
  }
  const cassette = cassetteSource instanceof Cassette ? cassetteSource : buildCassette(cassetteSource);
  if (typeof requestSource === "string") {
    return cassette.get(cassetteKey(requestSource, url, body));
  }
  return cassette.match(requestSource);
}
export const lookupCassette = matchCassette;

export default buildCassette;
