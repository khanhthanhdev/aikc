import type { Prisma } from "@prisma/client";
import { prisma } from "~/services/prisma";

const TOOL_TEXT_FIELDS = [
  "name",
  "nameVi",
  "tagline",
  "taglineVi",
  "description",
  "descriptionVi",
] as const;

/**
 * Tools that mention the term in one of the fields. Run the query through
 * `planForTerm`, so that it uses the index in prisma/search-index.sql.
 */
export const toolTextMatch = (
  term: string,
  fields: readonly (typeof TOOL_TEXT_FIELDS)[number][] = TOOL_TEXT_FIELDS
): Prisma.ToolWhereInput => ({
  OR: fields.map((field) => ({
    [field]: { contains: term, mode: "insensitive" },
  })),
});

/**
 * The same condition for the first few tools in name order, stated twice.
 *
 * Postgres assumes that any term matches 0.5% of the names, however rare it is,
 * and then expects to find a few matches quickly by walking all tools in name
 * order. Asking twice squares that guess and changes no result.
 */
export const toolTextMatchForTop = (term: string): Prisma.ToolWhereInput => ({
  AND: [toolTextMatch(term), toolTextMatch(term)],
});

/**
 * Runs text search queries in one transaction, planned for their actual term.
 *
 * Prisma's prepared statements otherwise end up with one plan for all terms,
 * and the index is right for a rare term but slow for a common or two-letter
 * one. The page cost is that of an SSD; the default overprices the index.
 */
export const planForTerm = async <
  Queries extends Prisma.PrismaPromise<unknown>[],
>(
  ...queries: Queries
): Promise<{ [K in keyof Queries]: Awaited<Queries[K]> }> => {
  const [, ...results] = await prisma.$transaction([
    prisma.$executeRaw`SELECT set_config('plan_cache_mode', 'force_custom_plan', true), set_config('random_page_cost', '1.1', true)`,
    ...queries,
  ]);
  return results as { [K in keyof Queries]: Awaited<Queries[K]> };
};
