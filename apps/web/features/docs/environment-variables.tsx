import type React from "react";
import {
  Badge,
  Callout,
  DataTable,
  Panel,
} from "@/components/techa/reui/kit";

interface EnvironmentVariable {
  name: string;
  purpose: string;
}

const ENVIRONMENT_VARIABLES: readonly EnvironmentVariable[] = [
  {
    name: "DATABASE_URL",
    purpose:
      "Postgres connection string used by the API, durable worker, and migrations; overrides the POSTGRES_* parts when set.",
  },
  {
    name: "POSTGRES_PASSWORD",
    purpose:
      "Required password for the docker compose Postgres service; there is no default password.",
  },
  {
    name: "POSTGRES_DB",
    purpose: "Database name used by the local Postgres service.",
  },
  {
    name: "POSTGRES_USER",
    purpose: "Role name used by the local Postgres service.",
  },
  {
    name: "PORT",
    purpose:
      "HTTP port for the receiver, v2 API, or web server, with KINTSUGI_PORT and KINTSUGI_RUNNER_PORT fallbacks.",
  },
  {
    name: "KINTSUGI_ENCRYPTION_KEY",
    purpose:
      "Key-encryption key for AES-256-GCM envelope encryption of stored n8n API keys. Set a stable value so encrypted credentials decrypt across restarts.",
  },
  {
    name: "KINTSUGI_ENCRYPTION_KEY_ID",
    purpose:
      "Optional key identifier recorded alongside encrypted API-key envelopes.",
  },
  {
    name: "LLM_PROVIDER",
    purpose:
      "Selects openrouter or deepseek for inconclusive diagnoses; blank keeps LLM diagnosis off.",
  },
  {
    name: "OPENROUTER_API_KEY",
    purpose:
      "Credential used when LLM_PROVIDER selects OpenRouter; unset keeps that provider off.",
  },
  {
    name: "DEEPSEEK_API_KEY",
    purpose:
      "Credential used when LLM_PROVIDER selects DeepSeek; unset keeps that provider off.",
  },
  {
    name: "KINTSUGI_MOCK_LLM",
    purpose:
      "Enables the deterministic mock LLM for local and test scenarios; blank keeps mock mode off.",
  },
  {
    name: "KINTSUGI_HOOK_MAX_BYTES",
    purpose: "Maximum accepted payload size for public error-hook requests.",
  },
  {
    name: "KINTSUGI_HOOK_RATE_LIMIT",
    purpose: "Per-instance fixed-window request limit for the error hook.",
  },
  {
    name: "KINTSUGI_HOOK_RATE_WINDOW_MS",
    purpose: "Fixed-window length in milliseconds for the error-hook rate limit.",
  },
  {
    name: "KINTSUGI_ARTIFACTS_DIR",
    purpose:
      "Local root directory for tenant-prefixed captured payloads, snapshots, and replay logs.",
  },
  {
    name: "KINTSUGI_ARTIFACT_RETENTION_DAYS",
    purpose: "Retention window used by the artifact retention job.",
  },
  {
    name: "KINTSUGI_RUNNER_URL",
    purpose:
      "Base URL of the customer-side replay runner used to dispatch isolated replay jobs.",
  },
  {
    name: "KINTSUGI_RUNNER_TOKEN_SECRET",
    purpose:
      "Shared HS256 secret used to sign short-lived replay job tokens between server and runner.",
  },
  {
    name: "KINTSUGI_PUBLISH_POLL_INTERVAL_MS",
    purpose: "Delay between n8n publication-status polls during publish.",
  },
  {
    name: "KINTSUGI_PUBLISH_POLL_TIMEOUT_MS",
    purpose:
      "Total wait before publication status degrades to in-progress or unknown.",
  },
  {
    name: "KINTSUGI_VERIFY_PROD_POLL_INTERVAL_SECONDS",
    purpose: "Delay between durable post-publish verification polls.",
  },
  {
    name: "KINTSUGI_WEB_ROOT",
    purpose:
      "Static web export root hosted by the receiver; defaults to the built export.",
  },
  {
    name: "KINTSUGI_API_URL",
    purpose:
      "API origin that the standalone web export host proxies /api and /hooks requests to; blank defaults to http://127.0.0.1:8080 and compose sets http://api:8080.",
  },
  {
    name: "DASHBOARD_TOKEN",
    purpose:
      "Bearer token guarding legacy dashboard mutations; blank disables the check for local use.",
  },
];

/**
 * Docs environment reference: variable names and purposes only. Values are
 * never rendered or interpolated into the static export.
 */
export function EnvironmentVariables(): React.ReactElement {
  const rows = ENVIRONMENT_VARIABLES.map((variable) => ({
    key: variable.name,
    cells: [
      <code
        key="name"
        translate="no"
        className="font-mono text-xs break-all whitespace-normal"
      >
        {variable.name}
      </code>,
      <span key="purpose" className="text-pretty text-xs whitespace-normal">
        {variable.purpose}
      </span>,
    ],
  }));

  return (
    <section
      id="environment-variables"
      aria-labelledby="environment-variables-heading"
      className="flex min-w-0 scroll-mt-6 flex-col gap-4"
    >
      <header className="flex min-w-0 flex-col gap-1.5">
        <Badge variant="outline" className="w-fit font-mono">
          Reference
        </Badge>
        <h2
          id="environment-variables-heading"
          className="cn-font-heading text-balance text-xl font-semibold tracking-tight"
        >
          Environment variables
        </h2>
        <p className="text-muted-foreground max-w-2xl text-pretty text-sm">
          Configure Kintsugi Cloud through the deployment environment or a
          local, gitignored env file. Unset optional variables disable their
          feature instead of failing startup; POSTGRES_PASSWORD is required by
          the compose database service.
        </p>
      </header>

      <Callout variant="info" title="Names only, no values">
        <p className="text-pretty">
          This reference lists variable names and purposes only. Real values
          belong in your environment or secret store and are never committed to
          the repository or embedded in this static page.
        </p>
      </Callout>

      <Panel
        title="Reference"
        description="Variable names and what each one controls."
      >
        <DataTable
          label="Environment variables"
          columns={[
            { key: "variable", label: "Variable" },
            { key: "purpose", label: "Purpose" },
          ]}
          rows={rows}
          minWidthClassName="min-w-[30rem]"
        />
      </Panel>
    </section>
  );
}
