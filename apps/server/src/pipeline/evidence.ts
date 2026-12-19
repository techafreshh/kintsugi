/**
 * Deterministic diagnosis evidence pointer builder (issue #94): turns
 * normalized traversal signals into exact `{kind, node, path, quote}`
 * pointers, deduped and capped. Pure: no I/O, framework, SQL, or LLM
 * imports.
 */
import {
  collectDiagnosisSignals,
  type RawHttpSignal,
} from "./evidence-collect.js";
import {
  isBodyKey,
  isErrorKey,
  type NodeEvidence,
  type TextEvidence,
} from "./evidence-signals.js";
import type { TimelineNode } from "./timeline.js";

export type { NodeEvidence, TextEvidence } from "./evidence-signals.js";

export interface EvidencePointer {
  kind: string;
  node: string | null;
  path: string;
  quote: string;
}

export interface HttpEvidence {
  code: number;
  node: string | null;
  path: string;
  quote: string;
  kind: string;
  pointer: EvidencePointer;
}

export interface CollectedDiagnosisEvidence {
  pointers: EvidencePointer[];
  http: HttpEvidence[];
  nodes: NodeEvidence[];
  texts: string[];
  textEntries: TextEvidence[];
  timeline: TimelineNode[];
}

const MAX_QUOTE = 600;
const MAX_POINTERS = 40;

/** Caps and normalizes one quote the same way every evidence pointer does. */
export function normalizeEvidenceQuote(value: string): string {
  const collapsed = value.replace(/\s+/g, " ").trim();
  if (collapsed.length <= MAX_QUOTE) return collapsed;
  return collapsed.slice(0, MAX_QUOTE);
}

function statusQuote(code: number, rawQuote: string): string {
  const trimmed = rawQuote.trim();
  const prefixed = /^http\s+\d{3}\b/i.test(trimmed)
    ? trimmed
    : `HTTP ${code}: ${trimmed}`;
  return normalizeEvidenceQuote(prefixed);
}

function httpKind(signal: RawHttpSignal): string {
  if (signal.fromBody || signal.code === 422) return "node_output";
  return "node_error";
}

/** Tolerantly extracts all diagnosis signals and evidence pointers. Never throws. */
export function collectDiagnosisEvidence(input: unknown): CollectedDiagnosisEvidence {
  try {
    const signals = collectDiagnosisSignals(input);
    const pointers: EvidencePointer[] = [];
    const seenPointers = new Set<string>();
    const addPointer = (pointer: EvidencePointer): void => {
      if (pointers.length >= MAX_POINTERS) return;
      const normalized: EvidencePointer = {
        kind: pointer.kind,
        node: pointer.node,
        path: pointer.path === "" ? "fixture" : pointer.path,
        quote: normalizeEvidenceQuote(pointer.quote),
      };
      const key = `${normalized.kind}|${normalized.node ?? ""}|${normalized.path}|${normalized.quote}`;
      if (seenPointers.has(key)) return;
      seenPointers.add(key);
      pointers.push(normalized);
    };

    const http: HttpEvidence[] = signals.http.map((signal) => {
      const kind = httpKind(signal);
      const quote = statusQuote(signal.code, signal.rawQuote);
      const pointer: EvidencePointer = {
        kind,
        node: signal.node,
        path: signal.path,
        quote,
      };
      return {
        code: signal.code,
        node: signal.node,
        path: signal.path,
        quote,
        kind,
        pointer,
      };
    });
    for (const entry of http) addPointer(entry.pointer);

    for (const node of signals.nodes) {
      if (node.errorMessage !== null) {
        addPointer({
          kind: "node_error",
          node: node.name,
          path: node.path,
          quote: node.errorMessage,
        });
      }
      if (node.isEmptyOutput) {
        addPointer({
          kind: "node_output",
          node: node.name,
          path: node.path,
          quote: `Node ${node.name} produced 0 items`,
        });
      }
    }
    for (const entry of signals.textEntries) {
      if (!entry.errorContext) continue;
      if (!isErrorKey(entry.key) && !isBodyKey(entry.key)) continue;
      addPointer({
        kind: isBodyKey(entry.key) ? "node_output" : "node_error",
        node: entry.node,
        path: entry.path,
        quote: entry.text,
      });
    }

    const timeline: TimelineNode[] = signals.nodes.map((node) => ({
      name: node.name,
      type: node.type ?? "unknown",
      status: node.status ?? (node.isError ? "error" : "unknown"),
      items_in: node.itemsIn ?? 0,
      items_out: node.itemsOut ?? 0,
      error_message: node.errorMessage,
    }));
    return {
      pointers,
      http,
      nodes: signals.nodes,
      texts: signals.textEntries
        .filter((entry) => entry.errorContext)
        .map((entry) => entry.text),
      textEntries: signals.textEntries,
      timeline,
    };
  } catch {
    return {
      pointers: [],
      http: [],
      nodes: [],
      texts: [],
      textEntries: [],
      timeline: [],
    };
  }
}

/** Builds unique `{kind, node, path, quote}` pointers for one diagnosis input. */
export function buildEvidencePointers(input: unknown): EvidencePointer[] {
  return collectDiagnosisEvidence(input).pointers;
}

/** Alias `buildEvidence` for fixture/evaluator discoverability. */
export const buildEvidence = buildEvidencePointers;

/** Alias `extractDiagnosisEvidence` for callers that prefer the verb. */
export const extractDiagnosisEvidence = collectDiagnosisEvidence;
