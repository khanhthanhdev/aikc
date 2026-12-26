"use strict";

const {
  default: FileSystemCache,
} = require("next/dist/server/lib/incremental-cache/file-system-cache");

const LINK_SEPARATOR = /,\s*(?=<)/u;

/** Drops what the proxy added to `Link` for the request that got rendered. */
const keepPreloadLinks = (link) =>
  String(link)
    .split(LINK_SEPARATOR)
    .filter((entry) => entry.includes("rel=preload"))
    .join(", ");

/**
 * Next's own page cache, minus two bugs that show once pages are static and get
 * rendered again while the server runs. Next 16.5 fixes both: remove this file
 * and `cacheHandler` in next.config.ts when upgrading to it.
 *
 * - The new .html is written to disk but not the new .rsc. Once the page leaves
 *   the 50 MB memory cache, or the server restarts, in-app navigation shows the
 *   page as it was at build time.
 * - The stored `Link` header includes the hreflang links of the request that
 *   triggered the render. Tools without a prerendered page share one shell, so
 *   they would all advertise the URLs of whichever tool was visited then.
 */
module.exports = class IsrCacheHandler extends FileSystemCache {
  set(key, data, ctx) {
    if (data?.kind !== "APP_PAGE") {
      return super.set(key, data, ctx);
    }

    const { link, ...headers } = data.headers ?? {};
    const page = {
      ...data,
      headers: link ? { ...headers, link: keepPreloadLinks(link) } : headers,
    };
    const isFullyStatic = typeof data.postponed !== "string";
    return super.set(
      key,
      page,
      isFullyStatic ? { ...ctx, isRoutePPREnabled: false } : ctx
    );
  }
};
