/**
 * Framework-free in-process Prometheus counter registry: validates metric and
 * label names, keeps monotonic per-label counters, and renders deterministic
 * Prometheus text exposition. No Node, HTTP, or SQL imports.
 */

export type MetricLabels = Readonly<Record<string, string>>;

export interface Counter {
  inc(labels?: MetricLabels, amount?: number): void;
  value(labels?: MetricLabels): number;
}

export interface MetricsRegistry {
  counter(name: string, help: string): Counter;
  render(): string;
}

const METRIC_NAME_PATTERN = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/;
const LABEL_NAME_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

interface Series {
  readonly labels: ReadonlyArray<readonly [string, string]>;
  value: number;
}

interface CounterFamily {
  readonly name: string;
  readonly help: string;
  readonly series: Map<string, Series>;
  handle: Counter | null;
}

function escapeHelp(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n");
}

function escapeLabelValue(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n");
}

function normalizeLabels(
  labels: MetricLabels | undefined,
): ReadonlyArray<readonly [string, string]> {
  if (labels === undefined) return [];
  const pairs: Array<readonly [string, string]> = [];
  for (const key of Object.keys(labels).sort()) {
    if (!LABEL_NAME_PATTERN.test(key)) {
      throw new Error(`invalid metric label name: ${key}`);
    }
    const raw = labels[key];
    if (typeof raw !== "string") {
      throw new Error(`metric label value for ${key} must be a string`);
    }
    pairs.push([key, raw]);
  }
  return pairs;
}

function seriesKey(pairs: ReadonlyArray<readonly [string, string]>): string {
  return pairs.map(([key, value]) => `${key}\u0000${value}`).join("\u0001");
}

function renderLabels(pairs: ReadonlyArray<readonly [string, string]>): string {
  if (pairs.length === 0) return "";
  const rendered = pairs
    .map(([key, value]) => `${key}="${escapeLabelValue(value)}"`)
    .join(",");
  return `{${rendered}}`;
}

/** Create an isolated in-memory counter registry. */
export function createMetricsRegistry(): MetricsRegistry {
  const families = new Map<string, CounterFamily>();

  return {
    counter(name: string, help: string): Counter {
      if (!METRIC_NAME_PATTERN.test(name)) {
        throw new Error(`invalid metric name: ${name}`);
      }
      const existing = families.get(name);
      if (existing !== undefined && existing.handle !== null) {
        return existing.handle;
      }
      const family: CounterFamily = {
        name,
        help: String(help),
        series: new Map(),
        handle: null,
      };
      const counter: Counter = {
        inc(labels?: MetricLabels, amount = 1): void {
          if (typeof amount !== "number" || !Number.isFinite(amount)) {
            throw new Error(`metric increment must be a finite number`);
          }
          if (amount < 0) {
            throw new Error(`metric increment must be non-negative`);
          }
          const pairs = normalizeLabels(labels);
          const key = seriesKey(pairs);
          const series = family.series.get(key);
          if (series === undefined) {
            family.series.set(key, { labels: pairs, value: amount });
          } else {
            series.value += amount;
          }
        },
        value(labels?: MetricLabels): number {
          const pairs = normalizeLabels(labels);
          return family.series.get(seriesKey(pairs))?.value ?? 0;
        },
      };
      family.handle = counter;
      families.set(name, family);
      return counter;
    },
    render(): string {
      const names = [...families.keys()].sort();
      const lines: string[] = [];
      for (const name of names) {
        const family = families.get(name);
        if (family === undefined || family.series.size === 0) continue;
        lines.push(`# HELP ${family.name} ${escapeHelp(family.help)}`);
        lines.push(`# TYPE ${family.name} counter`);
        const ordered = [...family.series.values()].sort((left, right) => {
          const leftKey = seriesKey(left.labels);
          const rightKey = seriesKey(right.labels);
          if (leftKey < rightKey) return -1;
          if (leftKey > rightKey) return 1;
          return 0;
        });
        for (const series of ordered) {
          lines.push(
            `${family.name}${renderLabels(series.labels)} ${String(series.value)}`,
          );
        }
      }
      return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
    },
  };
}
