/** Route contracts for the failures list and its row links (issue #104). */

export const FAILURES_LIST_PATH = "/failures";
export const FAILURES_APP_PATH = "/app/failures";

/** Row links always target the issue-named `/app/failures/<id>` detail path. */
export function failureDetailPath(id: string): string {
  return `/app/failures/${encodeURIComponent(id)}`;
}
