import fs from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCachedPublishedPreviewSitemapPages: vi.fn(async () => 1),
  getCachedIndexablePreviewSitemapEntries: vi.fn(async () => []),
  getAppOrigin: vi.fn(() => "https://example.test"),
}));

vi.mock("@/lib/search/public-cached", () => ({
  getCachedPublishedPreviewSitemapPages:
    mocks.getCachedPublishedPreviewSitemapPages,
  getCachedIndexablePreviewSitemapEntries:
    mocks.getCachedIndexablePreviewSitemapEntries,
}));
vi.mock("@/lib/auth/urls", () => ({
  getAppOrigin: mocks.getAppOrigin,
}));

import * as DealsSitemapIndexRoute from "@/app/(marketing)/deals/sitemap.xml/route";
import * as DealsSitemapPageRoute from "@/app/(marketing)/deals/sitemap/[id]/route";

const ROOT = path.resolve(__dirname, "../..");
const ROUTE_SOURCES = [
  "app/(marketing)/deals/sitemap.xml/route.ts",
  "app/(marketing)/deals/sitemap/[id]/route.ts",
];

function read(relativePath: string) {
  return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

describe("deals sitemap route caching", () => {
  beforeEach(() => {
    mocks.getCachedPublishedPreviewSitemapPages.mockClear();
    mocks.getCachedPublishedPreviewSitemapPages.mockResolvedValue(1);
    mocks.getCachedIndexablePreviewSitemapEntries.mockClear();
    mocks.getCachedIndexablePreviewSitemapEntries.mockResolvedValue([]);
  });

  it("runs both deals sitemap handlers dynamically instead of route-level ISR", () => {
    expect(DealsSitemapIndexRoute.dynamic).toBe("force-dynamic");
    expect(DealsSitemapPageRoute.dynamic).toBe("force-dynamic");
    expect("revalidate" in DealsSitemapIndexRoute).toBe(false);
    expect("revalidate" in DealsSitemapPageRoute).toBe(false);
    expect("generateStaticParams" in DealsSitemapPageRoute).toBe(false);
    expect("dynamicParams" in DealsSitemapPageRoute).toBe(false);

    for (const relative of ROUTE_SOURCES) {
      const source = read(relative);
      expect(source).toContain('export const dynamic = "force-dynamic";');
      expect(source).not.toContain("revalidate =");
      expect(source).not.toContain("generateStaticParams");
      expect(source).not.toContain("s-maxage");
      expect(source).toContain('"cache-control": "public, max-age=3600"');
    }
  });

  it("reads both sitemap handlers through the tagged public-preview caches", async () => {
    const index = await DealsSitemapIndexRoute.GET();
    expect(index.status).toBe(200);
    expect(index.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(await index.text()).toContain("<sitemapindex");
    expect(mocks.getCachedPublishedPreviewSitemapPages).toHaveBeenCalledTimes(1);

    const page = await DealsSitemapPageRoute.GET(
      new Request("https://example.test/deals/sitemap/0.xml"),
      { params: Promise.resolve({ id: "0.xml" }) },
    );
    expect(page.status).toBe(200);
    expect(page.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(mocks.getCachedIndexablePreviewSitemapEntries).toHaveBeenCalledWith(
      "https://example.test",
      0,
    );
  });

  it("keeps non-numeric and out-of-range sitemap ids as 404s", async () => {
    const nonNumeric = await DealsSitemapPageRoute.GET(
      new Request("https://example.test/deals/sitemap/not-a-page.xml"),
      { params: Promise.resolve({ id: "not-a-page.xml" }) },
    );
    expect(nonNumeric.status).toBe(404);
    expect(mocks.getCachedIndexablePreviewSitemapEntries).not.toHaveBeenCalled();

    const outOfRange = await DealsSitemapPageRoute.GET(
      new Request("https://example.test/deals/sitemap/1.xml"),
      { params: Promise.resolve({ id: "1.xml" }) },
    );
    expect(outOfRange.status).toBe(404);
    expect(mocks.getCachedIndexablePreviewSitemapEntries).not.toHaveBeenCalled();
  });

  it("caches sitemap DB reads under the public-preview tag", () => {
    const source = read("lib/search/public-cached.ts");
    expect(source).toContain(
      "countPublishedPreviewSitemapPages(createSupabaseAnonymousClient())",
    );
    expect(source).toContain(
      "listIndexablePreviewSitemapEntries(\n        createSupabaseAnonymousClient(),",
    );
    expect(source).toContain('["deals-sitemap-pages-v1"]');
    expect(source).toContain(
      '["deals-sitemap-entries-v1", origin, String(pageIndex)]',
    );
    expect(source).toContain('from "@/lib/cache/public-preview-remote"');
    expect(source.match(/tags: \[PUBLIC_PREVIEW_TAG\]/g)).toHaveLength(3);
  });
});
