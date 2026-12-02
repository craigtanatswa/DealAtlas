import type { NextFetchEvent, NextRequest } from "next/server";
import { NextRequest as Request, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerClient: vi.fn(),
  getUser: vi.fn(),
  adminRpc: vi.fn(),
  adminMaybeSingle: vi.fn(),
  landingCountFromRequest: vi.fn(),
  recordLandingCount: vi.fn(),
  publicPageRateLimitRule: vi.fn(),
  sharedRateLimit: vi.fn(),
  proxyUpdateSession: vi.fn(),
  actualUpdateSession: null as
    | null
    | ((request: NextRequest) => Promise<NextResponse>),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: mocks.createServerClient,
}));

vi.mock("@/lib/env/public", () => ({
  getPublicEnv: () => ({
    NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    rpc: mocks.adminRpc,
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: mocks.adminMaybeSingle,
        }),
      }),
    }),
  }),
}));

vi.mock("@/lib/analytics/landing-count", () => ({
  landingCountFromRequest: mocks.landingCountFromRequest,
  recordLandingCount: mocks.recordLandingCount,
}));

vi.mock("@/lib/security/rate-limit", () => ({
  clientKeyFromRequest: () => "test-client",
  publicPageRateLimitRule: mocks.publicPageRateLimitRule,
  retryAfterSeconds: () => 60,
  sharedRateLimit: mocks.sharedRateLimit,
}));

vi.mock("@/lib/supabase/update-session", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/supabase/update-session")>();
  mocks.actualUpdateSession = actual.updateSession;
  return {
    ...actual,
    updateSession: mocks.proxyUpdateSession,
  };
});

import { config, needsSession, proxy } from "@/proxy";

const EXPECTED_MATCHER = [
  "/app/:path*",
  "/admin/:path*",
  "/auth/:path*",
  "/login",
  "/signup",
  "/checkout/:path*",
  "/deals/:path*",
  "/design-system/:path*",
  "/pricing",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
  {
    source:
      "/((?!_next/static|_next/image|_next/data|api/|ingest/|favicon.ico|.*\\..*).*)",
    has: [{ type: "query", key: "utm_campaign" }],
  },
];

function fakeEvent(): { event: NextFetchEvent; waitUntil: ReturnType<typeof vi.fn> } {
  const waitUntil = vi.fn();
  return {
    event: { waitUntil } as unknown as NextFetchEvent,
    waitUntil,
  };
}

function request(path: string): NextRequest {
  return new Request(`https://www.dealatlas.example${path}`);
}

beforeEach(() => {
  mocks.createServerClient.mockReset();
  mocks.getUser.mockReset();
  mocks.adminRpc.mockReset();
  mocks.adminMaybeSingle.mockReset();
  mocks.landingCountFromRequest.mockReset();
  mocks.recordLandingCount.mockReset();
  mocks.publicPageRateLimitRule.mockReset();
  mocks.sharedRateLimit.mockReset();
  mocks.proxyUpdateSession.mockReset();

  mocks.createServerClient.mockReturnValue({
    auth: { getUser: mocks.getUser },
    rpc: mocks.adminRpc,
  });
  mocks.getUser.mockResolvedValue({ data: { user: null } });
  mocks.adminRpc.mockImplementation(async (fn: string) => {
    if (fn === "preview_slug_is_retired") {
      return { data: false, error: null };
    }
    return { data: null, error: null };
  });
  mocks.adminMaybeSingle.mockResolvedValue({ data: null, error: null });
  mocks.landingCountFromRequest.mockReturnValue(null);
  mocks.recordLandingCount.mockResolvedValue(undefined);
  mocks.publicPageRateLimitRule.mockReturnValue(null);
  mocks.sharedRateLimit.mockResolvedValue({
    ok: true,
    remaining: 1,
    resetAt: Date.now() + 60_000,
  });
  mocks.proxyUpdateSession.mockResolvedValue(NextResponse.next());
});

describe("proxy matcher", () => {
  it("pins the exact matcher array", () => {
    expect(config.matcher).toEqual(EXPECTED_MATCHER);
  });
});

describe("needsSession", () => {
  it.each([
    "/app",
    "/app/saved",
    "/admin",
    "/admin/deals",
    "/auth/callback",
    "/login",
    "/signup",
    "/checkout",
    "/checkout/success",
    "/deals",
    "/design-system",
    "/design-system/tokens",
    "/pricing",
    "/forgot-password",
    "/reset-password",
    "/verify-email",
  ])("is true for %s", (pathname) => {
    expect(needsSession(pathname)).toBe(true);
  });

  it.each([
    "/",
    "/guides/x",
    "/how-it-works",
    "/deals/some-slug",
  ])("is false for %s", (pathname) => {
    expect(needsSession(pathname)).toBe(false);
  });
});

describe("updateSession session refresh", () => {
  it("does not call Supabase auth getUser for a deal slug", async () => {
    mocks.adminMaybeSingle.mockResolvedValue({
      data: {
        slug: "some-slug-bbbbbbbb",
        deal_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        is_published: true,
        leakage_risk: "LOW",
        unpublished_by_admin: false,
        main_category: null,
      },
      error: null,
    });
    const response = await mocks.actualUpdateSession!(
      request("/deals/some-slug-bbbbbbbb"),
    );

    expect(response.status).toBe(200);
    expect(mocks.createServerClient).not.toHaveBeenCalled();
    expect(mocks.getUser).not.toHaveBeenCalled();
  });

  it.each(["/deals", "/pricing"])(
    "calls Supabase auth getUser for %s",
    async (pathname) => {
      await mocks.actualUpdateSession!(request(pathname));

      expect(mocks.createServerClient).toHaveBeenCalled();
      expect(mocks.getUser).toHaveBeenCalledTimes(1);
    },
  );
});

describe("proxy public UTM landing", () => {
  it("returns next without updateSession and schedules the landing count", async () => {
    const landingCount = {
      source: "none",
      medium: "none",
      campaign: "x",
      path: "/",
    };
    const scheduled = Promise.resolve();
    mocks.landingCountFromRequest.mockReturnValue(landingCount);
    mocks.recordLandingCount.mockReturnValue(scheduled);
    const { event, waitUntil } = fakeEvent();

    const response = await proxy(request("/?utm_campaign=x"), event);

    expect(response.status).toBe(200);
    expect(mocks.proxyUpdateSession).not.toHaveBeenCalled();
    expect(mocks.landingCountFromRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        nextUrl: expect.objectContaining({ pathname: "/" }),
      }),
    );
    expect(mocks.recordLandingCount).toHaveBeenCalledWith(landingCount);
    expect(waitUntil).toHaveBeenCalledWith(scheduled);
  });
});
