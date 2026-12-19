import type { AuthContext } from "../auth/service.js";

/** Hono environment shared by auth middleware and API routes. */
export interface AppEnv {
  Variables: {
    auth: AuthContext;
  };
}
