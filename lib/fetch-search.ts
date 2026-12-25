import type { ApiErrorBody } from "~/lib/api-error";

/**
 * Long enough for a slow answer on a 2 s round trip, short enough that a
 * request lost by the network does not leave the visitor waiting.
 */
const SEARCH_TIMEOUT_MS = 8000;
const RETRY_DELAY_MS = 500;

/** The server answered with an error, so asking again will not help. */
class SearchResponseError extends Error {}

const fetchOnce = async <T>(url: string, signal: AbortSignal): Promise<T> => {
  // AbortSignal.any() would be shorter, but Safari only has it since 17.4
  const controller = new AbortController();
  const abort = () => controller.abort();
  let isTimedOut = false;
  const timer = setTimeout(() => {
    isTimedOut = true;
    abort();
  }, SEARCH_TIMEOUT_MS);
  signal.addEventListener("abort", abort);

  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      const body: ApiErrorBody | null = await response.json().catch(() => null);
      throw new SearchResponseError(
        body?.error?.message ?? `HTTP ${response.status}`
      );
    }
    return await response.json();
  } catch (error) {
    throw isTimedOut ? new Error("The search took too long.") : error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
};

/**
 * Loads search results as the visitor types. Unlike server actions, which
 * Next.js sends one at a time, these requests run in parallel and stop when
 * `signal` aborts. A request that stalls or loses its connection is sent once
 * more before this rejects.
 */
export const fetchSearch = async <T>(
  path: `/api/search/${string}`,
  params: Record<string, string>,
  signal: AbortSignal
): Promise<T> => {
  const url = `${path}?${new URLSearchParams(params)}`;

  try {
    return await fetchOnce<T>(url, signal);
  } catch (error) {
    if (signal.aborted || error instanceof SearchResponseError) {
      throw error;
    }
  }

  await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  signal.throwIfAborted();
  return fetchOnce<T>(url, signal);
};
