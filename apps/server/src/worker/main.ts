/**
 * Thin v2 worker entrypoint (issue #87): loads config, starts the durable
 * queue, and registers consumers. All job logic lives under
 * `src/worker/handlers/`; no HTTP app or route is imported here.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { ArtifactStore } from "../artifacts/store.js";
import { loadServerConfig } from "../config.js";
import { createLogger, type Logger } from "../logging/index.js";
import { createCaptureRepository } from "../db/capture-repository.js";
import { createDiagnosisRepository } from "../db/diagnosis-repository.js";
import { createLlmTraceRepository } from "../db/llm-trace-repository.js";
import { createPatchPlanRepository } from "../db/patch-plan-repository.js";
import { createReplayRepository } from "../db/replay-repository.js";
import { createInstanceRepository } from "../db/instance-repository.js";
import { createVerifyProdRepository } from "../db/verify-prod-repository.js";
import { createPool } from "../db/pool.js";
import { createInstanceClientResolver } from "../n8n/index.js";
import { createLLMPort } from "../llm/index.js";
import {
  createCaptureService,
  createLlmDiagnosisService,
  createJsonArtifactReader,
  createPatchPlanService,
  type CaptureClientResolver,
} from "../pipeline/index.js";
import {
  createJobQueue,
  loadQueueSettings,
  type JobQueue,
  type QueueSettings,
} from "../queue/index.js";
import {
  CAPTURE_QUEUE,
  DEAD_LETTER_QUEUE,
  REPLAY_QUEUE,
  SKELETON_QUEUE,
  VERIFY_PROD_QUEUE,
} from "../queue/contracts.js";
import {
  createLocalRunnerClient,
  createReplayService,
  createRunnerClient,
  createRunnerStrategies,
  createTestRunStrategy,
  loadRunnerClientConfig,
  type TestRunClientResolver,
} from "../replay/index.js";
import { loadEncryptionConfig } from "../security/crypto.js";
import {
  createSpanLogEmitter,
  createTelemetry,
} from "../tracing/index.js";
import {
  createVerifyProdEnqueuer,
  createVerifyProdService,
  loadVerifyProdPollIntervalSeconds,
} from "../verify-prod/index.js";
import {
  createCaptureJobHandler,
  createConsumers,
  createReplayJobHandler,
  createVerifyProdJobHandler,
} from "./handlers/index.js";
import { traceConsumers } from "./tracing.js";

export interface WorkerHandle {
  queue: JobQueue;
  stop: () => Promise<void>;
}

export interface WorkerOptions {
  settings?: QueueSettings;
  startAttempts?: number;
  logger?: Logger;
}

function queueErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function startWorker(
  env: NodeJS.ProcessEnv = process.env,
  options: WorkerOptions = {},
): Promise<WorkerHandle> {
  const config = loadServerConfig(env);
  const logger = options.logger ?? createLogger({ service: "worker" });
  const telemetry = createTelemetry({
    env,
    serviceName: "worker",
    onSpan: createSpanLogEmitter(logger),
  });
  const settings = options.settings ?? loadQueueSettings(env);
  const queue = createJobQueue({
    databaseUrl: config.databaseUrl,
    settings,
    env,
    onError: (error) => {
      logger.error(`kintsugi queue error: ${queueErrorMessage(error)}`, {
        error: queueErrorMessage(error),
      });
    },
  });

  const appPool = createPool(config.databaseUrl);
  appPool.on("error", () => undefined);
  const instances = createInstanceRepository(appPool);
  const encryption = loadEncryptionConfig(env);
  const artifacts = new ArtifactStore({ env });
  const captureRepository = createCaptureRepository(appPool);
  const resolveInstanceClient = createInstanceClientResolver({
    repository: instances,
    encryption,
  });
  const resolveClient: CaptureClientResolver = (input) =>
    resolveInstanceClient(input);
  const artifactReader = createJsonArtifactReader(artifacts);
  const captureService = createCaptureService({
    repository: captureRepository,
    artifacts,
    resolveClient,
  });
  const diagnosisService = createLlmDiagnosisService({
    repository: createDiagnosisRepository(appPool),
    artifactReader,
    llm: createLLMPort(env),
    traces: createLlmTraceRepository(appPool),
  });
  const patchPlanningService = createPatchPlanService({
    repository: createPatchPlanRepository(appPool),
    artifactReader,
  });
  const captureHandler = createCaptureJobHandler(
    captureService,
    diagnosisService,
    patchPlanningService,
  );
  const resolveTestRunClient: TestRunClientResolver = async ({
    tenantId,
    instanceId,
  }) => {
    if (typeof instanceId !== "string" || instanceId.trim() === "") return null;
    return resolveInstanceClient({ tenantId, instanceId });
  };
  const testRunStrategy = createTestRunStrategy({
    resolveClient: resolveTestRunClient,
    artifactReader,
  });
  const runnerConfig = loadRunnerClientConfig(env);
  const runnerClient = runnerConfig.url === ""
    ? createLocalRunnerClient({ env })
    : createRunnerClient({ env });
  const runnerStrategies = createRunnerStrategies({
    client: runnerClient,
    artifactReader,
  });
  const replayService = createReplayService({
    repository: createReplayRepository(appPool),
    artifacts: {
      store: (input) => artifacts.store(input),
    },
    strategies: [testRunStrategy, ...runnerStrategies],
    artifactReader,
  });
  const replayHandler = createReplayJobHandler(replayService);
  const verifyProdService = createVerifyProdService({
    repository: createVerifyProdRepository(appPool),
    resolveClient: ({ tenantId, instanceId }) =>
      resolveInstanceClient({ tenantId, instanceId }),
  });
  const verifyProdEnqueuer = createVerifyProdEnqueuer(queue);
  const verifyProdHandler = createVerifyProdJobHandler(verifyProdService, {
    enqueue: (job) => verifyProdEnqueuer.enqueue(job),
    pollIntervalSeconds: loadVerifyProdPollIntervalSeconds(env),
  });

  let stopPromise: Promise<void> | null = null;
  const stop = (): Promise<void> => {
    if (stopPromise === null) {
      stopPromise = (async () => {
        try {
          await queue.stop();
        } finally {
          await telemetry.flush().catch(() => undefined);
          await appPool.end().catch(() => undefined);
        }
      })();
    }
    return stopPromise;
  };
  try {
    await queue.start({ attempts: options.startAttempts ?? 10 });
    const consumers = traceConsumers(
      createConsumers(queue.store, {
        capture: captureHandler,
        replay: replayHandler,
        verifyProd: verifyProdHandler,
      }),
      telemetry,
    );
    for (const consumer of consumers) {
      await queue.boss.work(consumer.queue, consumer.options, consumer.handler);
    }
  } catch (error) {
    await stop().catch(() => undefined);
    throw error;
  }
  return { queue, stop };
}

/** Direct-execution guard that survives bin symlinks (mirrors `src/cli.ts`). */
function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isMainModule()) {
  let handle: WorkerHandle | undefined;
  let shuttingDown = false;
  const logger = createLogger({ service: "worker" });
  logger.info("kintsugi worker starting");
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`kintsugi worker stopping (${signal})`, { signal });
    Promise.resolve(handle?.stop()).then(
      () => process.exit(0),
      (error: unknown) => {
        logger.error(`kintsugi worker stop failed: ${queueErrorMessage(error)}`, {
          error: queueErrorMessage(error),
        });
        process.exit(1);
      },
    );
  };
  startWorker(process.env, { logger }).then(
    (started) => {
      handle = started;
      process.once("SIGINT", () => shutdown("SIGINT"));
      process.once("SIGTERM", () => shutdown("SIGTERM"));
      logger.info(
        `kintsugi worker ready (queues: ${SKELETON_QUEUE}, ${DEAD_LETTER_QUEUE}, ${CAPTURE_QUEUE}, ${REPLAY_QUEUE}, ${VERIFY_PROD_QUEUE})`,
        {
          queues: [
            SKELETON_QUEUE,
            DEAD_LETTER_QUEUE,
            CAPTURE_QUEUE,
            REPLAY_QUEUE,
            VERIFY_PROD_QUEUE,
          ],
        },
      );
    },
    (error: unknown) => {
      logger.error(`kintsugi worker failed: ${queueErrorMessage(error)}`, {
        error: queueErrorMessage(error),
      });
      process.exitCode = 1;
    },
  );
}
