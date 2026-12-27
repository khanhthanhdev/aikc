import { searchPaletteItems } from "~/actions/search";
import { respondToSearch } from "~/lib/search/route";

/** Results for the command palette, in `mode` keyword or semantic. */
export function GET(req: Request): Promise<Response> {
  return respondToSearch(req, "search:palette", (params) =>
    searchPaletteItems({
      q: params.get("q") ?? "",
      mode: params.get("mode") as "keyword" | "semantic",
    })
  );
}
