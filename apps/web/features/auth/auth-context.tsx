"use client";

import type React from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { fetchMe } from "./client";
import { hasBrowserSession } from "./session-hint";
import type { AuthContext, AuthStatus } from "./types";

export interface AuthStateValue {
  status: AuthStatus;
  auth: AuthContext | null;
  error: string | null;
  refresh: () => Promise<void>;
}

interface AuthState {
  status: AuthStatus;
  auth: AuthContext | null;
  error: string | null;
}

const AuthStateContext = createContext<AuthStateValue | null>(null);

/**
 * Session provider for authenticated routes. Prechecks the readable marker
 * (the HttpOnly session cookie is invisible to JS) before fetching
 * `/api/auth/me`; a 401 becomes an inline `expired` state rather than a
 * redirect so the shell can keep the operator oriented.
 */
export function AuthProvider({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  const [state, setState] = useState<AuthState>({
    status: "loading",
    auth: null,
    error: null,
  });
  const requestRef = useRef(0);

  const refresh = useCallback(async (): Promise<void> => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setState({ status: "loading", auth: null, error: null });
    if (!hasBrowserSession()) {
      setState({ status: "anonymous", auth: null, error: null });
      return;
    }
    const result = await fetchMe();
    if (requestRef.current !== requestId) return;
    if (result.ok) {
      setState({ status: "authenticated", auth: result.auth, error: null });
      return;
    }
    if (result.reason === "expired") {
      setState({ status: "expired", auth: null, error: result.message });
      return;
    }
    setState({ status: "error", auth: null, error: result.message });
  }, []);

  useEffect(() => {
    void refresh();
    return () => {
      requestRef.current += 1;
    };
  }, [refresh]);

  const value = useMemo<AuthStateValue>(
    () => ({ ...state, refresh }),
    [state, refresh],
  );

  return (
    <AuthStateContext.Provider value={value}>
      {children}
    </AuthStateContext.Provider>
  );
}

export function useAuth(): AuthStateValue {
  const value = useContext(AuthStateContext);
  if (value === null) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return value;
}
