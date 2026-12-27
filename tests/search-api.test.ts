// @ts-expect-error The project has no type declarations for Bun
import { mock } from "bun:test";
import assert from "node:assert/strict";
import test from "node:test";

interface FindToolsArgs {
  select: Record<string, unknown>;
  where: { publishedAt?: unknown };
}
const toolQueries: FindToolsArgs[] = [];

// Next.js provides this module itself; outside its bundler the import throws
mock.module("server-only", () => ({}));
mock.module("~/lib/vector-store", () => ({
  hybridSearchToolVectors: () => Promise.resolve([]),
  searchCategoryVectors: () => Promise.resolve([]),
}));
mock.module("~/lib/semantic-cache", () => ({
  findCachedSearch: () => Promise.resolve(null),
  storeCachedSearch: () => Promise.resolve(),
}));
mock.module("~/services/prisma", () => ({
  prisma: {
    $executeRaw: () => Promise.resolve(0),
    $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
    tool: {
      findMany: (args: FindToolsArgs) => {
        toolQueries.push(args);
        return Promise.resolve([]);
      },
    },
    category: {
      findMany: () =>
        Promise.resolve([
          { id: "c1", slug: "chat", name: "Chat", description: "Not shown" },
        ]),
    },
    tag: { findMany: () => Promise.resolve([]) },
  },
}));

const { GET: getPalette } = await import("~/app/api/search/palette/route");
const { GET: getSuggestions } = await import(
  "~/app/api/search/suggestions/route"
);

const request = (path: string, params: Record<string, string>) =>
  new Request(
    `http://localhost/api/search/${path}?${new URLSearchParams(params)}`
  );

test("public search rejects queries outside its limits", async () => {
  const responses = await Promise.all([
    getSuggestions(request("suggestions", {})),
    getSuggestions(request("suggestions", { q: " a " })),
    getSuggestions(request("suggestions", { q: "a".repeat(101) })),
    getPalette(request("palette", { q: "a", mode: "keyword" })),
    getPalette(request("palette", { q: "a".repeat(201), mode: "keyword" })),
    getPalette(request("palette", { q: "chat", mode: "admin" })),
  ]);

  assert.deepEqual(
    responses.map(({ status }) => status),
    [400, 400, 400, 400, 400, 400]
  );
  assert.equal(toolQueries.length, 0);
});

test("public search refuses requests made by other sites", async () => {
  const fromSite = (site: string) => {
    const req = request("suggestions", { q: "a" });
    req.headers.set("sec-fetch-site", site);
    return getSuggestions(req);
  };

  assert.equal((await fromSite("cross-site")).status, 403);
  // Past the origin check, the one-letter query is what gets refused
  assert.equal((await fromSite("same-origin")).status, 400);
});

test("palette search only reads and returns published, public fields", async () => {
  const response = await getPalette(
    request("palette", { q: "chat", mode: "keyword" })
  );

  assert.equal(response.status, 200);
  const [query] = toolQueries;
  assert.ok(query.where.publishedAt);
  assert.deepEqual(Object.keys(query.select).sort(), [
    "faviconUrl",
    "id",
    "name",
    "nameVi",
    "slug",
    "tagline",
    "taglineVi",
    "websiteUrl",
  ]);

  const { categories } = await response.json();
  assert.deepEqual(categories, [{ id: "c1", slug: "chat", name: "Chat" }]);
});
