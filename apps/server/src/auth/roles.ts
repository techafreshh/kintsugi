/** Roles accepted by the auth layer and enforced by `users_role_check`. */
export const AUTH_ROLES = ["owner", "member"] as const;

export type Role = (typeof AUTH_ROLES)[number];

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (AUTH_ROLES as readonly string[]).includes(value);
}
