/**
 * Requests the home page once as the production server boots, so the one-time
 * cost of a first render (loading code, connecting to Postgres, filling the
 * tool list cache) does not fall on the first visitor.
 *
 * The home page needs only Postgres, and a failed query is not cached. Leave
 * out search and tool pages: while Qdrant is still starting they can fall back
 * to weaker results and cache those with cacheLife("max").
 */
const warmHomePage = async (): Promise<void> => {
  try {
    const response = await fetch(`http://127.0.0.1:${process.env.PORT}/en`, {
      headers: { accept: "text/html" },
      signal: AbortSignal.timeout(30_000),
    });
    // The tool list streams in last, so read to the end
    await response.arrayBuffer();
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
  } catch (error) {
    console.warn(
      "[warm-up] Home page request failed:",
      error instanceof Error ? error.message : error
    );
  }
};

// Next.js does not call this during `next build`
export function register(): void {
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.NODE_ENV === "production"
  ) {
    // Not awaited: Next.js already listens on PORT, but answers requests only
    // after register() returns, so waiting here would deadlock
    warmHomePage();
  }
}
