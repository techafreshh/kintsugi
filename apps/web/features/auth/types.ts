/** Public auth feature contracts (issue #103). */

/** `/api/auth/me` and login response context shape. */
export interface AuthContext {
  tenant_id: string;
  user_id: string;
  role: string;
  preview?: boolean;
}

export type AuthStatus =
  | "loading"
  | "authenticated"
  | "expired"
  | "error"
  | "anonymous";

export interface LoginInput {
  email: string;
  password: string;
  tenant_slug?: string;
}

export type LoginErrorCode =
  | "invalid_credentials"
  | "invalid_request"
  | "rate_limited"
  | "network"
  | "server";

export type LoginResult =
  | { ok: true; auth: AuthContext }
  | {
      ok: false;
      error: LoginErrorCode;
      message: string;
      retryAfterSeconds?: number;
    };

export type MeResult =
  | { ok: true; auth: AuthContext }
  | { ok: false; reason: "expired" | "error"; message: string };

export interface LogoutResult {
  ok: boolean;
  message?: string;
}

export interface RegisterInput {
  email: string;
  password: string;
  name?: string;
  tenant_name?: string;
  tenant_slug?: string;
}

export type RegisterErrorCode =
  | "invalid_request"
  | "tenant_exists"
  | "rate_limited"
  | "network"
  | "server";

export type RegisterResult =
  | { ok: true; auth: AuthContext }
  | {
      ok: false;
      error: RegisterErrorCode;
      message: string;
      retryAfterSeconds?: number;
    };
