import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, BASE_URL, clearCsrfToken } from "../api";
import {
  bootstrapAuth,
  changePassword,
  deleteAccount,
  fetchMe,
  forgotPassword,
  login,
  logout,
  probeReadyz,
  resetPassword,
  revokeOtherSessions,
  sendRegisterCode,
  updateProfile,
  verifyRegister,
} from "../auth";

const ME = "/v1/auth/me";
const REFRESH = "/v1/auth/refresh";
const READYZ = "/readyz";

const backendUser = {
  id: "u1",
  display_name: "Dev",
  email: "dev@example.com",
  role: "admin",
  created_at: "2024-01-01T00:00:00Z",
};

function json(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

type Handler = (url: string) => Response;

function mockFetch(handler: Handler): void {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) =>
      Promise.resolve(handler(String(input))),
    ),
  );
}

beforeEach(() => {
  // Force dev auto-login to a no-op so bootstrap exercises only the cookie and
  // health-probe branches deterministically, regardless of any local .env.local.
  vi.stubEnv("VITE_DEV_USERNAME", "");
  vi.stubEnv("VITE_DEV_PASSWORD", "");
  // The CSRF token lives in api.ts module state — reset it so token assertions
  // never depend on what a previous test happened to capture.
  clearCsrfToken();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  clearCsrfToken();
});

describe("bootstrapAuth", () => {
  it("returns authenticated when the session cookie is valid", async () => {
    mockFetch((url) => {
      if (url.endsWith(ME)) return json(backendUser);
      throw new Error(`unexpected fetch: ${url}`);
    });

    const result = await bootstrapAuth();

    expect(result.kind).toBe("authenticated");
    if (result.kind === "authenticated") {
      expect(result.user.email).toBe("dev@example.com");
    }
  });

  it("returns unauthenticated on 401 when the backend is ready", async () => {
    mockFetch((url) => {
      if (url.endsWith(REFRESH)) return json({ error: "no session" }, 401);
      if (url.endsWith(ME)) return json({ error: "no session" }, 401);
      if (url.endsWith(READYZ))
        return json({ status: "ready", database: true });
      throw new Error(`unexpected fetch: ${url}`);
    });

    const result = await bootstrapAuth();

    expect(result.kind).toBe("unauthenticated");
  });

  it("silently refreshes an expired access token and stays authenticated", async () => {
    // Cold start with an expired access cookie but a still-valid refresh cookie:
    // /auth/me 401s, the silent refresh succeeds, and the retried /auth/me works.
    let meCalls = 0;
    mockFetch((url) => {
      if (url.endsWith(REFRESH)) return json({ status: "ok" });
      if (url.endsWith(ME)) {
        meCalls += 1;
        return meCalls === 1
          ? json({ error: "access token expired" }, 401)
          : json(backendUser);
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const result = await bootstrapAuth();

    expect(result.kind).toBe("authenticated");
    if (result.kind === "authenticated") {
      expect(result.user.email).toBe("dev@example.com");
    }
    expect(meCalls).toBe(2); // probed, refreshed, then re-probed successfully
  });

  it("returns unavailable on 401 when /readyz reports the database down", async () => {
    mockFetch((url) => {
      if (url.endsWith(REFRESH)) return json({ error: "no session" }, 401);
      if (url.endsWith(ME)) return json({ error: "no session" }, 401);
      if (url.endsWith(READYZ))
        return json({ status: "not_ready", database: false }, 503);
      throw new Error(`unexpected fetch: ${url}`);
    });

    const result = await bootstrapAuth();

    expect(result.kind).toBe("unavailable");
    if (result.kind === "unavailable") {
      // 数据库没起来 = 服务器答了但没就绪，用「服务正在启动」区别于「连不上服务」。
      expect(result.reason).toBe("服务正在启动");
      expect(result.reason).not.toContain("请确认数据库");
    }
  });

  it("returns unavailable when /auth/me 500s (server reachable but broken)", async () => {
    mockFetch((url) => {
      if (url.endsWith(ME)) return json({ error: "boom" }, 500);
      if (url.endsWith(READYZ))
        return json({ status: "not_ready", database: false }, 503);
      throw new Error(`unexpected fetch: ${url}`);
    });

    const result = await bootstrapAuth();

    expect(result.kind).toBe("unavailable");
  });

  it("returns unavailable when the backend is unreachable (network error)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))),
    );

    const result = await bootstrapAuth();

    expect(result.kind).toBe("unavailable");
    if (result.kind === "unavailable") {
      expect(result.reason).toContain("连不上服务");
    }
  });

  it("returns unavailable when bootstrap probes time out", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.reject(
          new DOMException("The operation timed out.", "TimeoutError"),
        ),
      ),
    );

    const result = await bootstrapAuth();

    expect(result.kind).toBe("unavailable");
    if (result.kind === "unavailable") {
      expect(result.reason).toContain("连不上服务");
    }
  });
});

describe("probeReadyz", () => {
  it("classifies a JSON parse failure as parse, not unreachable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response("<html>bad gateway</html>", {
            status: 200,
            headers: { "Content-Type": "text/html" },
          }),
        ),
      ),
    );

    const diagnosis = await probeReadyz();
    expect(diagnosis.ok).toBe(false);
    if (diagnosis.ok) return;
    expect(diagnosis.kind).toBe("parse");
    expect(diagnosis.http_status).toBe(200);
    expect(diagnosis.reason).toBe("服务暂时不可用");
    expect(diagnosis.reason).not.toContain("连不上");
  });

  it("classifies a 503 /readyz body as http", async () => {
    mockFetch((url) => {
      if (url.endsWith(READYZ))
        return json({ status: "not_ready", database: false }, 503);
      throw new Error(`unexpected fetch: ${url}`);
    });

    const diagnosis = await probeReadyz();
    expect(diagnosis.ok).toBe(false);
    if (diagnosis.ok) return;
    expect(diagnosis.kind).toBe("http");
    expect(diagnosis.http_status).toBe(503);
    // 服务器答了、只是没就绪：文案要区别于「连不上」，也不得复述页面状态。
    expect(diagnosis.reason).toBe("服务正在启动");
  });

  it("classifies a fetch TypeError as network", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))),
    );

    const diagnosis = await probeReadyz();
    expect(diagnosis.ok).toBe(false);
    if (diagnosis.ok) return;
    expect(diagnosis.kind).toBe("network");
    expect(diagnosis.reason).toContain("连不上服务");
  });

  it("classifies AbortSignal timeout as timeout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.reject(
          new DOMException("The operation timed out.", "TimeoutError"),
        ),
      ),
    );

    const diagnosis = await probeReadyz();
    expect(diagnosis.ok).toBe(false);
    if (diagnosis.ok) return;
    expect(diagnosis.kind).toBe("timeout");
    expect(diagnosis.reason).toContain("连不上服务");
  });
});

interface Captured {
  url: string;
  method?: string;
  body: unknown;
  headers: Record<string, string>;
}

/** Stub fetch with a per-URL handler, recording each request's headers. */
function recordFetch(handler: Handler): Captured[] {
  const calls: Captured[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method,
        body: init?.body,
        headers: { ...((init?.headers as Record<string, string>) ?? {}) },
      });
      return Promise.resolve(handler(String(input)));
    }),
  );
  return calls;
}

/** Stub fetch, recording each call's url/method/parsed-body and replying with
 *  `response`, so account-ops tests can assert the exact request they sent. */
function captureFetch(response: Response): Captured[] {
  const calls: Captured[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method,
        body:
          typeof init?.body === "string" ? JSON.parse(init.body) : init?.body,
        headers: { ...((init?.headers as Record<string, string>) ?? {}) },
      });
      return Promise.resolve(response.clone());
    }),
  );
  return calls;
}

describe("changePassword", () => {
  it("POSTs current + new password to /auth/change-password", async () => {
    const calls = captureFetch(json({ status: "ok" }));

    await changePassword("old-pw", "brand-new-pw");

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain("/v1/auth/change-password");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body).toEqual({
      current_password: "old-pw",
      new_password: "brand-new-pw",
    });
  });

  it("rejects with ApiError when the current password is wrong", async () => {
    captureFetch(
      json({ error: { code: "auth", message: "当前密码不正确" } }, 401),
    );

    await expect(changePassword("nope", "brand-new-pw")).rejects.toBeInstanceOf(
      ApiError,
    );
  });
});

describe("updateProfile", () => {
  it("PATCHes only the provided fields and maps the response", async () => {
    const calls = captureFetch(
      json({ ...backendUser, display_name: "New Name" }),
    );

    const user = await updateProfile({ displayName: "New Name" });

    expect(calls[0].url).toContain("/v1/auth/me");
    expect(calls[0].method).toBe("PATCH");
    expect(calls[0].body).toEqual({ display_name: "New Name" });
    expect(user.displayName).toBe("New Name");
  });
});

describe("deleteAccount", () => {
  it("DELETEs /auth/me with the confirming password", async () => {
    const calls = captureFetch(json({ status: "ok" }));

    await deleteAccount("my-password");

    expect(calls[0].url).toContain("/v1/auth/me");
    expect(calls[0].method).toBe("DELETE");
    expect(calls[0].body).toEqual({ password: "my-password" });
  });
});

describe("logout", () => {
  /** Reply 403 CSRF_FAILED to the logout, 200 (+ token) to everything else. */
  const refuseLogout: Handler = (url) =>
    url.endsWith("/v1/auth/logout")
      ? json(
          {
            error: {
              code: "CSRF_FAILED",
              message: "CSRF token missing or invalid. Re-login and retry.",
            },
          },
          403,
        )
      : json({ status: "ok" }, 200, { "X-CSRF-Token": "tok-live" });

  it("wipes local session state even when the server refuses the logout", async () => {
    const calls = recordFetch(refuseLogout);
    await revokeOtherSessions(); // captures tok-live

    await expect(logout()).resolves.toBeUndefined();

    // A mutating call after logout must no longer carry the dead session's token:
    // proof the local wipe ran instead of being skipped by the thrown 403.
    await revokeOtherSessions();
    const afterLogout = calls[calls.length - 1];
    expect(afterLogout.url).toContain("/v1/auth/sessions/revoke-others");
    expect(afterLogout.headers["X-CSRF-Token"]).toBeUndefined();
  });

  it("still clears local state on a transport failure", async () => {
    const calls = recordFetch((url) => {
      if (url.endsWith("/v1/auth/logout")) throw new TypeError("offline");
      return json({ status: "ok" }, 200, { "X-CSRF-Token": "tok-live" });
    });
    await revokeOtherSessions();

    await expect(logout()).resolves.toBeUndefined();

    await revokeOtherSessions();
    expect(calls[calls.length - 1].headers["X-CSRF-Token"]).toBeUndefined();
  });
});

describe("email register / reset", () => {
  it("POSTs register send-code with the inbox only and returns expires_in", async () => {
    const calls = captureFetch(json({ status: "accepted", expires_in: 900 }));
    const result = await sendRegisterCode("alice@example.com");
    expect(calls[0].url).toContain("/v1/auth/register/send-code");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body).toEqual({ email: "alice@example.com" });
    expect(result.expiresIn).toBe(900);
  });

  it("falls back when register send-code omits expires_in", async () => {
    captureFetch(new Response(null, { status: 202 }));
    const result = await sendRegisterCode("alice@example.com");
    expect(result.expiresIn).toBe(600);
  });

  it("POSTs register verify with email + code + password", async () => {
    const calls = captureFetch(
      json({ ...backendUser, email: "alice@example.com" }),
    );
    const user = await verifyRegister(
      "alice@example.com",
      "123456",
      "password1",
    );
    expect(calls[0].url).toContain("/v1/auth/register/verify");
    expect(calls[0].body).toEqual({
      email: "alice@example.com",
      code: "123456",
      password: "password1",
    });
    expect(user.email).toBe("alice@example.com");
  });

  it("POSTs register verify with display_name when nickname is provided", async () => {
    const calls = captureFetch(
      json({ ...backendUser, email: "alice@example.com", display_name: "小艾" }),
    );
    await verifyRegister("alice@example.com", "123456", "password1", "小艾");
    expect(calls[0].body).toEqual({
      email: "alice@example.com",
      code: "123456",
      password: "password1",
      display_name: "小艾",
    });
  });

  it("POSTs password forgot / reset", async () => {
    const forgot = captureFetch(new Response(null, { status: 202 }));
    await forgotPassword("alice@example.com");
    expect(forgot[0].url).toContain("/v1/auth/password/forgot");
    expect(forgot[0].body).toEqual({ email: "alice@example.com" });

    const reset = captureFetch(json({ status: "ok" }));
    await resetPassword("alice@example.com", "123456", "newpass12");
    expect(reset[0].url).toContain("/v1/auth/password/reset");
    expect(reset[0].body).toEqual({
      email: "alice@example.com",
      code: "123456",
      new_password: "newpass12",
    });
  });
});

describe("revokeOtherSessions", () => {
  it("POSTs /auth/sessions/revoke-others", async () => {
    const calls = captureFetch(json({ status: "ok" }));

    await revokeOtherSessions();

    expect(calls[0].url).toContain("/v1/auth/sessions/revoke-others");
    expect(calls[0].method).toBe("POST");
  });
});

describe("login", () => {
  it("cookie login posts email + password", async () => {
    const calls = captureFetch(json({ user: backendUser }));

    await login("dev@example.com", "secret");

    expect(calls[0].url).toContain("/v1/auth/login");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body).toEqual({
      email: "dev@example.com",
      password: "secret",
    });
  });
});
