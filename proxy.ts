import type { NextFetchEvent, NextRequest } from "next/server";
import { NextResponse } from "next/server";

import {
  landingCountFromRequest,
  recordLandingCount,
} from "@/lib/analytics/landing-count";
import { shouldHideDesignSystem } from "@/lib/env/production";
import {
  clientKeyFromRequest,
  publicPageRateLimitRule,
  retryAfterSeconds,
  sharedRateLimit,
} from "@/lib/security/rate-limit";
import { updateSession } from "@/lib/supabase/update-session";

export async function proxy(request: NextRequest, event: NextFetchEvent) {
  const pathname = request.nextUrl.pathname;
  if (
    (pathname === "/design-system" || pathname.startsWith("/design-system/")) &&
    shouldHideDesignSystem(
      {
        NODE_ENV: process.env.NODE_ENV,
        VERCEL: process.env.VERCEL,
        VERCEL_ENV: process.env.VERCEL_ENV,
      },
      request.nextUrl.hostname,
    )
  ) {
    return new NextResponse(null, { status: 404, statusText: "Not Found" });
  }

  const rule = request.method === "GET" ? publicPageRateLimitRule(pathname) : null;
  if (rule) {
    const limited = await sharedRateLimit(
      clientKeyFromRequest(request, rule.bucket),
      rule.limit,
      rule.windowMs,
    );
    if (!limited.ok) {
      return new NextResponse("Too many requests. Try again shortly.", {
        status: 429,
        headers: {
          "Retry-After": String(retryAfterSeconds(limited)),
          "Cache-Control": "no-store",
          "Content-Type": "text/plain; charset=utf-8",
        },
      });
    }
  }

  const landingCount = landingCountFromRequest(request);
  if (landingCount) {
    event.waitUntil(recordLandingCount(landingCount));
  }

  if (pathname.startsWith("/deals/")) {
    return updateSession(request);
  }
  if (needsSession(pathname)) {
    return updateSession(request);
  }
  return NextResponse.next();
}

export function needsSession(pathname: string): boolean {
  return (
    pathname === "/app" ||
    pathname.startsWith("/app/") ||
    pathname === "/admin" ||
    pathname.startsWith("/admin/") ||
    pathname.startsWith("/auth/") ||
    pathname === "/login" ||
    pathname === "/signup" ||
    pathname === "/checkout" ||
    pathname.startsWith("/checkout/") ||
    pathname === "/deals" ||
    pathname.startsWith("/design-system") ||
    pathname === "/pricing" ||
    pathname === "/forgot-password" ||
    pathname === "/reset-password" ||
    pathname === "/verify-email"
  );
}

export const config = {
  matcher: [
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
  ],
};
