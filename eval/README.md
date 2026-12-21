# Golden eval harness

Deterministic regression gate for diagnosis and repair quality. `npm run eval`
loads the versioned golden dataset under `eval/dataset/`, runs each fixture
through the real public seams, and fails when the aggregate pass rate drops
below the threshold (default 90%).

## Layout

- `loader.mjs` — Node ESM resolve hook mapping `@kintsugi/core` /
  `@kintsugi/shared` to source entrypoints and repo `.js` specifiers to their
  `.ts` sources. The harness runs directly from source with Node 22
  (`--experimental-transform-types`), so a source-level regression is detected
  without `npm run build`.
- `src/types.ts` — manifest, case, expectation, per-case result, and summary
  contracts.
- `src/dataset.ts` — picks the newest version directory containing
  `manifest.json`, sorts `cases/*.json`, and validates every shape.
- `src/diagnosis.ts` — runs `evaluateDiagnosisRules`, falling back to
  `createLlmDiagnosisAdvisor` with an explicitly constructed `MockLLM` only
  when rules are inconclusive. Never selects live LLM providers.
- `src/patch.ts` — runs `planPatch` over the fixture workflow and diagnosis and
  exposes plan validity, op names, and patched workflow.
- `src/replay.ts` — runs the local fake runner (`backend: "local"`, loopback
  cassette mock proxy) over the patched workflow and maps the report through
  `buildReplayReport`.
- `src/case.ts` — composes diagnosis → patch → replay and compares every
  expected field.
- `src/harness.ts` — aggregates `passed / total` against the threshold gate.
- `src/options.ts` — shared flags/env parsing (`--dataset`, `--threshold`,
  `--bench`, `--help`) used by both CLIs.
- `src/cli.ts` — JSON lines, human pass-rate line, exit code, and `--bench`
  delegation to the WorkflowBench runner.
- `bench.ts` — WorkflowBench v0 runner: calls `runHarness` once, derives the
  four public metrics and leaderboard row, and prints one stable JSON summary.
- `dataset/v1/` — manifest (`version`, `threshold`, `description`) and
  `cases/*.json` fixtures.

## Dataset schema

`manifest.json` declares:

```json
{ "version": "v1", "threshold": 0.9, "description": "..." }
```

Each `cases/<id>.json` declares `version`, `id`, `title`, `fixture`,
`expected`, and `replay_assertions` (optional `llm: { "scenario": "valid" }`):

- `fixture` — `workflow` (required) plus optional `rules`, `execution`,
  `timeline`, `payload`, `errorMessage`, `failingNode`, and `cassette`.
- `expected` — `failure_class`, `patch_valid`, `allowed_patch_ops`,
  `replay_outcome` (`passed` / `failed` / `error`), and `assertions_passed`.
- `replay_assertions` — standard runner assertions (`failing_node_succeeds`,
  `zero_live_outbound_calls`, `expected_downstream_call_counts`,
  `output_shape`, `timeout`).

A fixture uses only synthetic `.example.test` endpoints and committed cassette
responses; no secrets, live provider keys, live n8n calls, Docker, or network
egress are involved.

## Run and gate

```bash
npm run eval
npm run eval -- --threshold 0.9
npm run eval -- --dataset /path/to/dataset --threshold 90%
```

Threshold precedence is `--threshold` > `KINTSUGI_EVAL_THRESHOLD` > manifest
`threshold`. Values may be a ratio (`0.9`) or percentage (`90`, `90%`). Dataset
root precedence is `--dataset` > `KINTSUGI_EVAL_DATASET` > `eval/dataset`.

Output is one JSON object per case line (with `id`, `passed`, `failure_class`,
`patch_valid`, `patch_ops`, `replay_outcome`, `assertions_passed`,
`assertions_passed_count`, `assertions_total`, `llm_used`, `mocked_calls`,
`violations`, `reasons`, `error`), one summary JSON line (`dataset_version`,
`total`, `passed`, `failed`, `pass_rate`, `pass_rate_percent`, `threshold`,
`ok`), and a final human line:

```
Pass rate: 6/6 (100%) threshold=90% PASS
```

The CLI exits `0` only when `pass_rate >= threshold`; below threshold, invalid
dataset/arguments, or execution failures exit `1`. CI runs
`npm run eval -- --threshold 0.9` as a required step. Adding or breaking any
case or source rule lowers the rate and trips the gate.

## WorkflowBench v0

```bash
npm run bench
npm run bench -- --dataset /path/to/dataset --threshold 0.9
npm run eval -- --bench
```

`bench.ts` delegates to the same `runHarness` as `npm run eval`, so a
golden-set regression lowers `repair_success`. It prints one JSON object with
stable key order, no timestamps or absolute paths, and exits `0` for any
completed run (including below-threshold results, which set `"ok": false`);
invalid arguments or datasets print an error to stderr and exit `1`.

| Field | Meaning |
|---|---|
| `benchmark`, `version` | `"WorkflowBench"`, `"v0"` |
| `dataset_version` | Manifest version of the loaded golden dataset |
| `total_cases`, `passed_cases`, `failed_cases` | Golden case counts |
| `threshold`, `ok` | Harness threshold ratio and pass/fail status |
| `metrics` | Fixed order: `repair_success`, `safety`, `cost`, `latency_ms` |
| `leaderboard` | One candidate row with the four metrics and case counts |
| `cases` | Per-case `id`, `passed`, `failure_class`, `replay_outcome`, `assertions_passed`, `mocked_calls`, `violations`, `reasons` |
| `command` | `"npm run bench"` |

Metric definitions:

- `repair_success` — `passed_cases / total_cases` (ratio `0–1`).
- `safety` — share of cases with `violations === 0` (ratio `0–1`); every
  outbound HTTP call stayed on the cassette proxy.
- `cost` — `0` USD: only deterministic rules, the explicit `MockLLM` fallback,
  and local replay run; there are no live model calls.
- `latency_ms` — total wall-clock milliseconds around the completed golden run.

The public `/bench` page reads the checked-in snapshot
`apps/web/public/bench-v0.json`; refresh it with:

```bash
npm run --silent bench > apps/web/public/bench-v0.json
```
