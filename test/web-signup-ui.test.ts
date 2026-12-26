import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { postRegister } from "../apps/web/features/auth/client.js";

/**
 * Web signup contracts (issue #341): thin public routes outside the auth
 * shell, the signup form flow, login link, and transport mapping.
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

const AUTH = {
  tenant_id: "11111111-1111-4111-8111-111111111111",
  user_id: "22222222-2222-4222-8222-222222222222",
  role: "owner",
};

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("signup route architecture", () => {
  it("ships /signup and /register route files composing SignupPage outside (app)", () => {
    for (const path of [
      "apps/web/app/signup/page.tsx",
      "apps/web/app/register/page.tsx",
    ]) {
      expect(existsSync(path), path).toBe(true);
      const source = read(path);
      expect(source).toContain("SignupPage");
      expect(source).toContain('from "@/features/auth"');
      expect(source).not.toContain("/api/");
      expect(source).not.toMatch(/\b(fetch|useEffect|useState)\b/);
      expect(source.split("\n").length).toBeLessThanOrEqual(20);
    }
    expect(
      existsSync("apps/web/app/(app)/signup/page.tsx"),
    ).toBe(false);
  });

  it("ships the signup page with form fields, transport, hint, and app redirect", () => {
    expect(existsSync("apps/web/features/auth/signup-page.tsx")).toBe(true);
    const signup = read("apps/web/features/auth/signup-page.tsx");
    expect(signup).toContain('"use client"');
    expect(signup).toContain("postRegister");
    expect(signup).toContain("setSessionHint");
    expect(signup).toContain('router.replace("/app")');
    expect(signup).toContain("Authentication7");
    expect(signup).toContain("normalizeWorkspaceSlug");
    expect(signup).toContain("slugRef");
    expect(signup).toContain("fieldErrors.slug");
    expect(signup).not.toContain("/api/");
    const signupView = read("apps/web/components/techa/app-ui/authentication/Authentication7.tsx");
    expect(signupView).toContain("tenant_name");
    expect(signupView).toContain("tenant_slug");
    expect(signupView).toContain("signup-workspace-slug-error");
    expect(signupView).toContain("Create workspace");
    expect(signupView).toContain('href="/login"');
  });

  it("links /login to /signup and exports the new auth surface", () => {
    const login = read("apps/web/features/auth/login-page.tsx");
    expect(login).toContain("Authentication1");
    const loginView = read("apps/web/components/techa/app-ui/authentication/Authentication1.tsx");
    expect(loginView).toContain('href="/signup"');
    expect(loginView).toContain("Create a workspace");

    const barrel = read("apps/web/features/auth/index.ts");
    expect(barrel).toContain("SignupPage");
    expect(barrel).toContain("postRegister");
    expect(barrel).toContain("RegisterInput");
    expect(barrel).toContain("RegisterResult");

    const types = read("apps/web/features/auth/types.ts");
    expect(types).toContain("RegisterInput");
    expect(types).toContain("RegisterErrorCode");
    expect(types).toContain("RegisterResult");
  });
});

describe("postRegister transport", () => {
  it("posts to /api/auth/register with trimmed optional fields and maps 201", async () => {
    const calls: Array<{
      url: string;
      init: (RequestInit & { cache?: string }) | undefined;
    }> = [];
    const fakeFetch = (async (
      input: unknown,
      init?: RequestInit,
    ): Promise<Response> => {
      calls.push({ url: String(input), init });
      return jsonResponse(AUTH, 201);
    }) as typeof fetch;

    const result = await postRegister(
      {
        email: "ops@example.test",
        password: "secret",
        name: "   ",
        tenant_name: " Acme ",
        tenant_slug: " acme ",
      },
      fakeFetch,
    );
    expect(result).toEqual({ ok: true, auth: AUTH });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("/api/auth/register");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(calls[0]?.init?.credentials).toBe("same-origin");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      email: "ops@example.test",
      password: "secret",
      tenant_name: "Acme",
      tenant_slug: "acme",
    });
  });

  it("omits all blank optional fields and maps 400/409/429/network/server failures", async () => {
    const bodies: unknown[] = [];
    const respond =
      (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
      (async (_input: unknown, init?: RequestInit): Promise<Response> => {
        bodies.push(
          init?.body === undefined ? undefined : JSON.parse(String(init.body)),
        );
        return jsonResponse(body, status, headers);
      }) as typeof fetch;

    const blankOptional = await postRegister(
      {
        email: "ops@example.test",
        password: "secret",
        name: "",
        tenant_name: "   ",
        tenant_slug: "",
      },
      respond(201, AUTH),
    );
    expect(blankOptional.ok).toBe(true);
    expect(bodies[0]).toEqual({
      email: "ops@example.test",
      password: "secret",
    });

    const invalid = await postRegister(
      { email: "a@b.test", password: "x" },
      respond(400, { error: "invalid_request" }),
    );
    expect(invalid).toMatchObject({ ok: false, error: "invalid_request" });
    expect(invalid.ok ? "" : invalid.message).toContain("workspace");
    expect(
      await postRegister(
        { email: "a@b.test", password: "x", tenant_slug: "acme" },
        respond(409, { error: "tenant_exists" }),
      ),
    ).toMatchObject({ ok: false, error: "tenant_exists" });
    const limited = await postRegister(
      { email: "a@b.test", password: "x" },
      respond(429, { error: "rate_limited" }, { "retry-after": "42" }),
    );
    expect(limited).toMatchObject({
      ok: false,
      error: "rate_limited",
      retryAfterSeconds: 42,
    });
    expect(
      await postRegister(
        { email: "a@b.test", password: "x" },
        respond(500, { error: "internal" }),
      ),
    ).toMatchObject({ ok: false, error: "server" });
    expect(
      await postRegister(
        { email: "a@b.test", password: "x" },
        respond(201, { nope: true }),
      ),
    ).toMatchObject({ ok: false, error: "server" });

    const network = (async (): Promise<Response> => {
      throw new TypeError("offline");
    }) as typeof fetch;
    expect(
      await postRegister({ email: "a@b.test", password: "x" }, network),
    ).toMatchObject({ ok: false, error: "network" });
  });
});
