import "server-only";

import { unstable_cache } from "next/cache";

import { PUBLIC_PREVIEW_TAG } from "@/lib/cache/public-preview-remote";
import type { PublicDealPreview, PublicDealSearchResult } from "@/lib/search/dto";
import {
  countPublishedPreviewSitemapPages,
  getPublicDealPreviewBySlug,
  listIndexablePreviewSitemapEntries,
  searchLiveHomePreviews,
  type IndexablePreviewSitemapEntry,
} from "@/lib/search/public";
import { createSupabaseAnonymousClient } from "@/lib/supabase/anonymous";

export const getCachedHomeLivePreviews = unstable_cache(
  (): Promise<PublicDealSearchResult> =>
    searchLiveHomePreviews(createSupabaseAnonymousClient()),
  ["home-live-previews-v1"],
  { revalidate: 86400, tags: [PUBLIC_PREVIEW_TAG] },
);

export const getCachedPublishedPreviewSitemapPages = unstable_cache(
  (): Promise<number> =>
    countPublishedPreviewSitemapPages(createSupabaseAnonymousClient()),
  ["deals-sitemap-pages-v1"],
  { revalidate: 86400, tags: [PUBLIC_PREVIEW_TAG] },
);

export function getCachedIndexablePreviewSitemapEntries(
  origin: string,
  pageIndex: number,
): Promise<IndexablePreviewSitemapEntry[]> {
  return unstable_cache(
    () =>
      listIndexablePreviewSitemapEntries(
        createSupabaseAnonymousClient(),
        origin,
        pageIndex,
      ),
    ["deals-sitemap-entries-v1", origin, String(pageIndex)],
    { revalidate: 86400, tags: [PUBLIC_PREVIEW_TAG] },
  )();
}

export function getCachedPublicDealPreview(
  slug: string,
): Promise<PublicDealPreview | null> {
  return unstable_cache(
    () => getPublicDealPreviewBySlug(createSupabaseAnonymousClient(), slug),
    ["public-deal-preview-v1", slug],
    { revalidate: 86400, tags: ["public-preview", `public-preview:${slug}`] },
  )();
}
