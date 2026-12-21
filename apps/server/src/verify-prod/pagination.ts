/**
 * Bounded paginated execution traversal over the verification client port
 * (issue #264): always requests an explicit page size, follows `nextCursor`
 * until exhausted, and guards against cursor cycles and runaway page counts.
 */
import { parseExecutionPage } from "./select.js";
import type {
  ListExecutionsQuery,
  VerifyExecutionSummary,
  VerifyExecutionsClient,
} from "./types.js";

export const EXECUTION_PAGE_LIMIT = 100;
export const MAX_EXECUTION_PAGES = 100;

export interface ListAllExecutionsOptions {
  pageLimit?: number;
  maxPages?: number;
}

export async function listAllExecutions(
  client: VerifyExecutionsClient,
  filters: Omit<ListExecutionsQuery, "limit" | "cursor"> = {},
  options: ListAllExecutionsOptions = {},
): Promise<VerifyExecutionSummary[]> {
  const pageLimit = options.pageLimit ?? EXECUTION_PAGE_LIMIT;
  const maxPages = options.maxPages ?? MAX_EXECUTION_PAGES;
  const executions: VerifyExecutionSummary[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page += 1) {
    const query: ListExecutionsQuery = { ...filters, limit: pageLimit };
    if (cursor !== null) query.cursor = cursor;
    const payload = await client.listExecutions(query);
    const parsed = parseExecutionPage(payload);
    executions.push(...parsed.executions);
    const next = parsed.nextCursor;
    if (next === null || seenCursors.has(next)) break;
    seenCursors.add(next);
    cursor = next;
  }
  return executions;
}
