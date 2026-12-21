/** Public barrel for the auth feature (issue #103). */

export { AuthProvider, useAuth, type AuthStateValue } from "./auth-context";
export { AuthGate } from "./auth-gate";
export { TenantContext } from "./tenant-context";
export { LoginPage } from "./login-page";
export { SignupPage } from "./signup-page";
export { fetchMe, postLogin, postLogout, postRegister } from "./client";
export {
  clearSessionHint,
  hasBrowserSession,
  setSessionHint,
} from "./session-hint";
export type {
  AuthContext,
  AuthStatus,
  LoginErrorCode,
  LoginInput,
  LoginResult,
  LogoutResult,
  MeResult,
  RegisterErrorCode,
  RegisterInput,
  RegisterResult,
} from "./types";
