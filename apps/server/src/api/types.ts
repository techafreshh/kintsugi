import type { LoginAttempt } from "../auth/rate-limit.js";
import type { AuthContext, LoginInput } from "../auth/service.js";

/** Request state shared between the login throttle middleware and handler. */
export interface LoginRateLimitState {
  attempt: LoginAttempt;
  input: LoginInput;
}

/** Hono environment shared by auth middleware and API routes. */
export interface AppEnv {
  Variables: {
    auth: AuthContext;
    loginRateLimit: LoginRateLimitState;
    streamingResponse?: boolean;
  };
}
