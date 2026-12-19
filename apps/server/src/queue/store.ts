/**
 * Queue infrastructure persistence (issue #87): the idempotency ledger, the
 * dead-letter record table, and the skeleton side-effect ledger. SQL lives
 * here; callers inject a query pool/client (admin connection, unscoped).
 */

export interface QueueQueryResult {
  rows: Array<Record<string, unknown>>;
}

export interface QueueQueryClient {
  query(text: string, params?: unknown[]): Promise<QueueQueryResult>;
}

export interface ClaimIdempotencyInput {
  idempotencyKey: string;
  queueName: string;
  jobId: string;
}

export interface RecordSideEffectInput {
  idempotencyKey: string;
  jobId?: string | null;
  queueName: string;
  payload?: unknown;
}

export interface RecordDeadLetterInput {
  jobId: string;
  jobName: string;
  idempotencyKey?: string | null;
  failureCount: number;
  retryCount: number;
  error?: string | null;
  payload?: unknown;
}

export interface QueueStore {
  /** Claims a key in the caller's transaction; false when already claimed. */
  claimIdempotencyKey(
    client: QueueQueryClient,
    input: ClaimIdempotencyInput,
  ): Promise<boolean>;
  /** Records one side effect per key; true when newly inserted. */
  recordSideEffect(input: RecordSideEffectInput): Promise<boolean>;
  /** Records one dead-letter row per failed job; true when newly inserted. */
  recordDeadLetter(input: RecordDeadLetterInput): Promise<boolean>;
}

function serializePayload(payload: unknown): string {
  if (payload === undefined || payload === null) return "{}";
  try {
    return JSON.stringify(payload);
  } catch {
    return "{}";
  }
}

export async function claimIdempotencyKey(
  client: QueueQueryClient,
  input: ClaimIdempotencyInput,
): Promise<boolean> {
  const result = await client.query(
    `INSERT INTO queue_idempotency (idempotency_key, queue_name, job_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING idempotency_key`,
    [input.idempotencyKey, input.queueName, input.jobId],
  );
  return result.rows.length > 0;
}

export function createQueueStore(pool: QueueQueryClient): QueueStore {
  return {
    claimIdempotencyKey(client, input) {
      return claimIdempotencyKey(client, input);
    },

    async recordSideEffect(input): Promise<boolean> {
      const result = await pool.query(
        `INSERT INTO queue_side_effects
           (idempotency_key, job_id, queue_name, payload)
         VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING id`,
        [
          input.idempotencyKey,
          input.jobId ?? null,
          input.queueName,
          serializePayload(input.payload),
        ],
      );
      return result.rows.length > 0;
    },

    async recordDeadLetter(input): Promise<boolean> {
      const result = await pool.query(
        `INSERT INTO dead_letter_jobs
           (job_id, job_name, idempotency_key, failure_count, retry_count, error, payload)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
         ON CONFLICT (job_id) DO NOTHING
         RETURNING id`,
        [
          input.jobId,
          input.jobName,
          input.idempotencyKey ?? null,
          input.failureCount,
          input.retryCount,
          input.error ?? null,
          serializePayload(input.payload),
        ],
      );
      return result.rows.length > 0;
    },
  };
}
