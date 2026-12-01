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

function isPrefetchRequest(request: NextRequest): boolean {
  if (request.headers.get("next-router-prefetch") !== null) {
    return true;
  }
  const purpose = `${request.headers.get("purpose") ?? ""} ${request.headers.get("sec-purpose") ?? ""}`;
  return purpose.toLowerCase().includes("prefetch");
}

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

  // The deals index is public and has no slug gate, so a prefetch can skip the
  // proxy entirely. Deal pages still run the gate so legacy slugs keep their
  // redirect/410/404 behaviour even when reached through a prefetched link.
  if (pathname === "/deals" && isPrefetchRequest(request)) {
    return NextResponse.next();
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

  return updateSession(request);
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
  ],
};
