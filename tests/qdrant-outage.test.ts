// @ts-expect-error The project has no type declarations for Bun
import { mock } from "bun:test";
import assert from "node:assert/strict";
import test from "node:test";
import type { SearchResult } from "~/lib/search/types";
import { CircuitBreaker, SearchOrchestrator } from "~/lib/search-strategy";

const actual = await import("~/env");
const env = { ...actual.env, QDRANT_URL: "http://qdrant.test:6333" };
mock.module("~/env", () => ({ ...actual, env }));
const qdrant = await import("~/services/qdrant");

test("a collection check that failed is tried again", async () => {
  const realFetch = globalThis.fetch;
  const checks = [
    qdrant.ensureToolsCollection,
    qdrant.ensureHybridCollection,
    qdrant.ensureSemanticCacheCollection,
    qdrant.ensureAlternativesCollection,
    qdrant.ensureCategoriesCollection,
    qdrant.ensureSearchCacheCollection,
  ];

  try {
    globalThis.fetch = (() =>
      Promise.reject(new TypeError("fetch failed"))) as typeof fetch;
    for (const check of checks) {
      await assert.rejects(check());
    }

    globalThis.fetch = (() =>
      Promise.resolve(
        Response.json({ result: { exists: true }, status: "ok", time: 0 })
      )) as typeof fetch;
    for (const check of checks) {
      await check();
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

const createSearch = (semantic: () => SearchResult<string>) => {
  const breaker = new CircuitBreaker({
    failureThreshold: 5,
    halfOpenAfterMs: 60_000,
    successThreshold: 3,
  });
  const keyword = {
    canHandle: (mode: string) => mode === "keyword",
    execute: () => Promise.resolve(createResult([])),
  };
  const orchestrator = new SearchOrchestrator<string, unknown, null>({
    circuitBreaker: breaker,
    fallbackStrategy: keyword,
    strategies: [
      {
        canHandle: (mode) => mode === "semantic",
        execute: () => Promise.resolve(semantic()),
      },
      keyword,
    ],
  });
  return { breaker, orchestrator };
};

const createResult = (
  items: string[],
  errors?: SearchResult<string>["metadata"]["errors"]
): SearchResult<string> => ({
  items,
  metadata: {
    errors,
    hasFallback: false,
    matchType: "semantic",
    mode: "semantic",
    usedQdrant: !errors,
  },
  totalCount: items.length,
});

const failedSearch = () =>
  createResult(["keyword match"], [
    { code: "QDRANT_UNAVAILABLE", message: "down" },
  ] as SearchResult<string>["metadata"]["errors"]);

test("searches that find nothing do not pause semantic search", async () => {
  const { breaker, orchestrator } = createSearch(() => createResult([]));
  for (let i = 0; i < 6; i += 1) {
    await orchestrator.search("semantic", "nothing like this", null);
  }
  assert.equal(breaker.getState(), "closed");
});

test("Qdrant errors pause semantic search even when keywords still match", async () => {
  const { breaker, orchestrator } = createSearch(failedSearch);
  for (let i = 0; i < 5; i += 1) {
    assert.equal(breaker.getState(), "closed");
    await orchestrator.search("semantic", "chat", null);
    // Says nothing about Qdrant, so it must not reset the count
    await orchestrator.search("keyword", "chat", null);
  }
  assert.equal(breaker.getState(), "open");
});
