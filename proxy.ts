import { type NextRequest, NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import createIntlMiddleware from "next-intl/middleware";
import { hasAdminAccess } from "./lib/admin-access";
import { findMissingDetailPageLocale } from "./lib/missing-detail-page";
import {
  appendMarkdownVary,
  MARKDOWN_MEDIA_TYPE,
  preferredRepresentation,
} from "~/lib/markdown-negotiation";
import { routing } from "./i18n/routing";

const intlMiddleware = createIntlMiddleware(routing);

const LOGIN_PATHS = ["/login", routing.pathnames["/login"].vi];

/**
 * Rewrite the `Link` header so alternate-hreflang URLs use the canonical
 * site origin instead of the internal host (e.g. 0.0.0.0:5175).
 *
 * next-intl builds the Link header from the incoming request's Host header,
 * which may leak internal infrastructure addresses.  When
 * NEXT_PUBLIC_SITE_URL is set, we rewrite the origin in every `<…>` URL
 * found in the Link header to match the public domain.
 */
function rewriteLinkHeader(response: NextResponse): void {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  if (!siteUrl) {
    return;
  }

  const linkHeader = response.headers.get("Link");
  if (!linkHeader) {
    return;
  }

  let siteOrigin: string;
  try {
    siteOrigin = new URL(siteUrl).origin;
  } catch {
    return; // invalid URL – leave the header untouched
  }

  // Replace every URL origin inside angle brackets with the canonical one.
  // Pattern matches `<scheme://host[:port]/…>` and replaces the origin.
  const rewritten = linkHeader.replace(
    /<(https?:\/\/[^/]+)(\/[^>]*)>/g,
    (_match, _origin, path) => `<${siteOrigin}${path}>`
  );

  if (rewritten !== linkHeader) {
    response.headers.set("Link", rewritten);
  }
}

// Matches no route, so Next renders the localized not-found page with a 404
const MISSING_PAGE_PATH = "__not-found";

const STATIC_FILES =
  /^\/(en|vi)\/(icon-192\.png|icon-512\.png|favicon\.ico|manifest\.json|openapi\.json)$/;

const usesSecureAuthCookies = (req: NextRequest) => {
  const authUrl = process.env.AUTH_URL ?? process.env.NEXTAUTH_URL;

  if (authUrl) {
    return authUrl.startsWith("https://");
  }

  return (
    req.nextUrl.protocol === "https:" ||
    req.headers.get("x-forwarded-proto") === "https"
  );
};

/**
 * Determines whether a request to a content-negotiated route is eligible
 * for representation negotiation (e.g. text/html vs text/markdown).
 *
 * Server Actions (POST with next-action) and Next.js internal RSC requests
 * (with RSC headers or text/x-component) should never undergo Markdown
 * negotiation or be rejected with 406.
 */
function isContentNegotiable(req: NextRequest): boolean {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return false;
  }

  if (
    req.headers.has("next-action") ||
    req.headers.has("rsc") ||
    req.headers.has("next-router-state-tree") ||
    req.headers.has("next-router-prefetch") ||
    req.headers.get("accept")?.includes("text/x-component")
  ) {
    return false;
  }

  return true;
}

export default async function middleware(req: NextRequest) {
  const { nextUrl } = req;
  const normalizedPathname = nextUrl.pathname.replace(/\/+$/, "") || "/";
  const markdownLocale =
    normalizedPathname === "/vi" || normalizedPathname === "/vi.md"
      ? "vi"
      : "en";
  const isMarkdownHomepage =
    normalizedPathname === "/" ||
    normalizedPathname === "/en" ||
    normalizedPathname === "/vi";

  if (
    normalizedPathname === "/en.md" ||
    normalizedPathname === "/vi.md"
  ) {
    const markdownUrl = nextUrl.clone();
    markdownUrl.pathname = `/api/markdown/${markdownLocale}`;
    const response = NextResponse.rewrite(markdownUrl);
    appendMarkdownVary(response.headers);
    return response;
  }

  if (isMarkdownHomepage && isContentNegotiable(req)) {
    const representation = preferredRepresentation(req.headers.get("accept"));
    if (representation === MARKDOWN_MEDIA_TYPE) {
      const markdownUrl = nextUrl.clone();
      markdownUrl.pathname = `/api/markdown/${markdownLocale}`;
      const response = NextResponse.rewrite(markdownUrl);
      appendMarkdownVary(response.headers);
      return response;
    }

    if (representation === null) {
      return new Response(
        "Not Acceptable\n\nAvailable: text/html, text/markdown\n",
        {
          status: 406,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            Vary: "Accept, Accept-Encoding",
          },
        }
      );
    }
  }

  // Redirect locale-prefixed static files to the root path
  const staticMatch = nextUrl.pathname.match(STATIC_FILES);
  if (staticMatch) {
    return NextResponse.redirect(new URL(`/${staticMatch[2]}`, nextUrl));
  }

  // Admin routes - protect with auth
  if (nextUrl.pathname.startsWith("/admin")) {
    const token = await getToken({
      req,
      secret: process.env.AUTH_SECRET,
      secureCookie: usesSecureAuthCookies(req),
    });
    if (!token) {
      return NextResponse.redirect(new URL("/login", nextUrl));
    }
    // A valid token is not enough: the account may have been blocked or
    // removed from /admin/users since it signed in.
    if (!(await hasAdminAccess(token.email))) {
      return NextResponse.redirect(new URL("/login?error=AccessDenied", nextUrl));
    }
    return NextResponse.next();
  }

  // Unknown tool / category / tag: a real 404 status, not a streamed soft 404
  const missingPageLocale = await findMissingDetailPageLocale(nextUrl.pathname);
  if (missingPageLocale) {
    return NextResponse.rewrite(
      new URL(`/${missingPageLocale}/${MISSING_PAGE_PATH}`, nextUrl)
    );
  }

  // Let next-intl handle all other routes without invoking auth middleware
  const response = intlMiddleware(req);
  if (isMarkdownHomepage && isContentNegotiable(req)) {
    appendMarkdownVary(response.headers);
    const markdownPath =
      normalizedPathname === "/" ? "/en.md" : `${normalizedPathname}.md`;
    response.headers.append(
      "Link",
      `<${markdownPath}>; rel="alternate"; type="text/markdown"`
    );
  }
  response.headers.append("Link", "</llms.txt>; rel=\"describedby\"");
  rewriteLinkHeader(response);
  // Prerendered pages would otherwise allow a year of stale-while-revalidate:
  // browsers and CDNs could keep showing a page after an admin changed it.
  // Only the server's own cache hears about edits, so always ask it. Not
  // "no-cache": Next copies this onto the request, where that word turns off
  // the 304 answer to a matching ETag. The login page shows the account's
  // email, so it keeps the "no-store" of a page rendered per request.
  if (!LOGIN_PATHS.some((path) => normalizedPathname.endsWith(path))) {
    response.headers.set(
      "Cache-Control",
      "private, max-age=0, must-revalidate"
    );
  }
  return response;
}

export const config = {
  matcher: [
    /*
     * Match all paths except for:
     * 1. /api/ routes
     * 2. /_next/ (Next.js internals)
     * 3. /_proxy/ (proxies for third-party services)
     * 4. /_static/ (static files inside /public folder)
     * 5. Metadata files: favicon.ico, sitemap.xml, robots.txt, manifest.webmanifest, .well-known, opengraph.png
     * biome-ignore format: complex regex pattern for Next.js middleware matcher
     */
    "/((?!api/|_next/|_proxy/|_static/|icons/|icon-192\\.png|icon-512\\.png|favicon.ico|manifest.json|openapi.json|opengraph.png|llms(?:-full)?\\.txt|sitemap(?:-\\d+)?.xml|robots.txt|manifest.webmanifest|.well-known).*)",
  ],
};
