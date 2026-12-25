import {
  internalServerErrorResponse,
  invalidRequestResponse,
  originNotAllowedResponse,
} from "~/lib/api-error";
import {
  isSameOrigin,
  rateLimitByIp,
  rateLimitResponse,
} from "~/lib/rate-limit";

/**
 * Per IP and route. A search is sent at most every 150 ms while typing, so one
 * visitor cannot pass 400 a minute, and usually stays under 20 per search. A
 * whole campus can share one address: this leaves room for about 60 searches a
 * minute from it, and still stops a script from flooding the database.
 */
const SEARCH_RATE_LIMIT_PER_MINUTE = 1200;

/** Answers a GET request with the result of one of the public search actions. */
export const respondToSearch = async (
  req: Request,
  scope: string,
  search: (
    params: URLSearchParams
  ) => Promise<[data: unknown, error: { code: string } | null]>
): Promise<Response> => {
  // Browsers leave out Origin on same-origin GET requests, but also when
  // another site loads this URL as an image, which would spend the visitor's
  // quota. Sec-Fetch-Site tells the two apart.
  if (
    req.headers.get("sec-fetch-site") === "cross-site" ||
    !isSameOrigin(req, { allowMissingOrigin: true })
  ) {
    return originNotAllowedResponse();
  }

  const limited = rateLimitByIp(req, {
    scope,
    limit: SEARCH_RATE_LIMIT_PER_MINUTE,
    windowSeconds: 60,
  });
  if (!limited.success) {
    return rateLimitResponse(limited);
  }

  const [data, error] = await search(new URL(req.url).searchParams);
  if (error) {
    return error.code === "INPUT_PARSE_ERROR"
      ? invalidRequestResponse()
      : internalServerErrorResponse();
  }

  return Response.json(data, { headers: { "Cache-Control": "no-store" } });
};
