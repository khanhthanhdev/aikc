import { suggestSearchItems } from "~/actions/search";
import { respondToSearch } from "~/lib/search/route";

/** Suggestions for the homepage search box. */
export function GET(req: Request): Promise<Response> {
  return respondToSearch(req, "search:suggestions", (params) =>
    suggestSearchItems({ q: params.get("q") ?? "" })
  );
}
