import type React from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Card,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";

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
 * Docs environment reference (issue #110): variable names and purposes only.
 * Values are never rendered or interpolated into the static export.
 */
export function EnvironmentVariables(): React.ReactElement {
  return (
    <section
      id="environment-variables"
      aria-labelledby="environment-variables-heading"
      className="flex min-w-0 scroll-mt-6 flex-col gap-4"
    >
      <header className="flex min-w-0 flex-col gap-1.5">
        <h2
          id="environment-variables-heading"
          className="text-balance font-serif text-xl font-semibold tracking-tight text-foreground"
        >
          Environment variables
        </h2>
        <p className="max-w-2xl text-pretty text-sm text-muted-foreground">
          Configure Kintsugi Cloud through the deployment environment or a
          local, gitignored env file. Unset optional variables disable their
          feature instead of failing startup; POSTGRES_PASSWORD is required by
          the compose database service.
        </p>
      </header>

      <Alert variant="info" className="min-w-0 font-sans">
        <AlertTitle>Names only, no values</AlertTitle>
        <AlertDescription>
          <p className="text-pretty">
            This reference lists variable names and purposes only. Real values
            belong in your environment or secret store and are never committed
            to the repository or embedded in this static page.
          </p>
        </AlertDescription>
      </Alert>

      <Card className="min-w-0 overflow-hidden">
        <CardHeader className="p-4">
          <CardTitle render={<h3 />} className="font-serif text-base">
            Reference
          </CardTitle>
        </CardHeader>
        <CardPanel className="p-0">
          <dl className="flex min-w-0 flex-col divide-y divide-border">
            {ENVIRONMENT_VARIABLES.map((variable) => (
              <div
                key={variable.name}
                className="flex min-w-0 flex-col gap-1 px-4 py-3 sm:flex-row sm:gap-4"
              >
                <dt className="min-w-0 sm:w-64 sm:shrink-0">
                  <code
                    translate="no"
                    className="block min-w-0 break-all whitespace-pre-wrap font-mono text-xs text-foreground"
                  >
                    {variable.name}
                  </code>
                </dt>
                <dd className="min-w-0 text-pretty text-sm text-muted-foreground">
                  {variable.purpose}
                </dd>
              </div>
            ))}
          </dl>
        </CardPanel>
      </Card>
    </section>
  );
}
