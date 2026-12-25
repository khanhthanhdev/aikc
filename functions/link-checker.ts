import { validateLink } from "~/lib/link-validator";
import { inngestLogger } from "~/lib/logger";
import { revalidatePublicToolCaches } from "~/lib/public-tool-cache";
import { deleteHybridToolVector } from "~/lib/vector-store";
import { inngest } from "~/services/inngest";
import { prisma } from "~/services/prisma";

const BATCH_SIZE = 50;
const FUNCTION_ID = "link.checker";
/** Broken links are checked again after this delay before the tool is hidden. */
const RECHECK_DELAY = "10m";

interface BrokenTool {
  id: string;
  slug: string;
  url: string;
}

/**
 * Weekly check of every published tool's website. A link that is broken
 * (see validateLink) on two checks RECHECK_DELAY apart gets its tool
 * unpublished: hidden from the site, kept in the admin as Draft, and removed
 * from Qdrant so chat and search stop suggesting it. Re-publishing it in the
 * admin brings it back.
 *
 * Inngest sends the output of every finished step back on each call, and fails
 * the run once it passes 32 MiB, so steps return only what later code reads.
 * Give a step a new id when its output changes shape: a run in flight during a
 * deploy would otherwise replay the old one.
 *
 * Inngest also stops a run at 1,000 steps. With two steps per batch that is
 * 24,850 tools; raise BATCH_SIZE before the catalog gets there.
 */
export const linkChecker = inngest.createFunction(
  { concurrency: { limit: 1 }, id: FUNCTION_ID },
  { cron: "0 3 * * 0" }, // Run every Sunday at 3 AM
  async ({ step }) => {
    const functionStartTime = performance.now();

    try {
      inngestLogger.functionStarted(FUNCTION_ID, "cron.link-checker", {});

      const plan = await step.run("plan-batches", async () => {
        const stepStartTime = performance.now();
        inngestLogger.stepStarted("plan-batches", FUNCTION_ID);

        try {
          const startedAt = new Date();
          const result = await prisma.tool.findMany({
            orderBy: { id: "asc" },
            select: { id: true },
            where: { publishedAt: { lte: startedAt } },
          });
          const duration = performance.now() - stepStartTime;
          inngestLogger.stepCompleted(
            "plan-batches",
            FUNCTION_ID,
            undefined,
            duration
          );
          inngestLogger.info(
            `Found ${result.length} published tools to check`,
            {
              functionId: FUNCTION_ID,
              totalTools: result.length,
            }
          );
          return {
            // The first id of each batch.
            batchStarts: result
              .filter((_, index) => index % BATCH_SIZE === 0)
              .map((tool) => tool.id),
            startedAt,
            total: result.length,
          };
        } catch (error) {
          inngestLogger.stepError(
            "plan-batches",
            FUNCTION_ID,
            undefined,
            error
          );
          throw error;
        }
      });

      const { batchStarts, startedAt, total } = plan;

      inngestLogger.info(
        `Processing ${total} tools in ${batchStarts.length} batches`,
        {
          batchCount: batchStarts.length,
          batchSize: BATCH_SIZE,
          functionId: FUNCTION_ID,
          totalTools: total,
        }
      );

      // Built outside step.run, which is skipped when Inngest replays.
      let brokenCount = 0;
      let fixedCount = 0;
      const failedTools: BrokenTool[] = [];

      for (const [index, firstId] of batchStarts.entries()) {
        // Tools published after the start wait for the next run.
        const inBatch = {
          id: { gte: firstId, lt: batchStarts[index + 1] },
          publishedAt: { lte: startedAt },
        };

        const checked = await step.run(`check-links-${index}`, async () => {
          const stepStartTime = performance.now();
          inngestLogger.stepStarted(`check-links-${index}`, FUNCTION_ID);

          try {
            const batch = await prisma.tool.findMany({
              select: {
                id: true,
                isBroken: true,
                slug: true,
                websiteUrl: true,
              },
              where: inBatch,
            });
            const checks = await Promise.all(
              batch.map(async (tool) => {
                const result = await validateLink(tool.websiteUrl);
                return {
                  id: tool.id,
                  isNowBroken: !result.isValid,
                  slug: tool.slug,
                  url: tool.websiteUrl,
                  wasBroken: tool.isBroken,
                };
              })
            );

            const duration = performance.now() - stepStartTime;
            inngestLogger.batchProcessed(
              index,
              batch.length,
              (index + 1) * batch.length,
              FUNCTION_ID
            );
            inngestLogger.stepCompleted(
              `check-links-${index}`,
              FUNCTION_ID,
              undefined,
              duration
            );
            const broken = checks.filter((check) => check.isNowBroken);
            return {
              broken: broken.map(
                ({ id, slug, url }): BrokenTool => ({ id, slug, url })
              ),
              fixed: checks.filter(
                (check) => check.wasBroken && !check.isNowBroken
              ).length,
              newlyBroken: broken.filter((check) => !check.wasBroken).length,
            };
          } catch (error) {
            inngestLogger.stepError(
              `check-links-${index}`,
              FUNCTION_ID,
              undefined,
              error
            );
            throw error;
          }
        });

        failedTools.push(...checked.broken);
        fixedCount += checked.fixed;
        brokenCount += checked.newlyBroken;

        await step.run(`save-links-${index}`, async () => {
          const stepStartTime = performance.now();
          inngestLogger.stepStarted(`save-links-${index}`, FUNCTION_ID);

          try {
            const brokenIds = checked.broken.map((tool) => tool.id);
            const lastCheckedAt = new Date();
            await prisma.tool.updateMany({
              data: { isBroken: false, lastCheckedAt },
              where: { ...inBatch, id: { ...inBatch.id, notIn: brokenIds } },
            });
            await prisma.tool.updateMany({
              data: { isBroken: true, lastCheckedAt },
              where: { ...inBatch, id: { in: brokenIds } },
            });
            const duration = performance.now() - stepStartTime;
            inngestLogger.stepCompleted(
              `save-links-${index}`,
              FUNCTION_ID,
              undefined,
              duration
            );
          } catch (error) {
            inngestLogger.stepError(
              `save-links-${index}`,
              FUNCTION_ID,
              undefined,
              error
            );
            throw error;
          }
        });
      }

      let unpublished: {
        id: string;
        slug: string;
        url: string;
        reason: string;
      }[] = [];

      if (failedTools.length) {
        // A site that is down for a moment should not lose its listing.
        await step.sleep("wait-before-second-check", RECHECK_DELAY);

        const confirmed = await step.run("recheck-dead-links", async () => {
          const checks = await Promise.all(
            failedTools.map(async (tool) => {
              const result = await validateLink(tool.url);
              return {
                ...tool,
                isBroken: !result.isValid,
                reason: result.error ?? `HTTP ${result.statusCode}`,
              };
            })
          );
          return checks
            .filter((check) => check.isBroken)
            .map(({ isBroken: _, ...tool }) => tool);
        });

        unpublished = await step.run("unpublish-dead-tools", async () => {
          const stepStartTime = performance.now();
          inngestLogger.stepStarted("unpublish-dead-tools", FUNCTION_ID);

          try {
            const now = new Date();
            const confirmedIds = new Set(confirmed.map((tool) => tool.id));

            // The first failure was a blip: drop the flag set in save-links.
            await prisma.tool.updateMany({
              data: { isBroken: false, lastCheckedAt: now },
              where: {
                id: {
                  in: failedTools
                    .filter((tool) => !confirmedIds.has(tool.id))
                    .map((tool) => tool.id),
                },
              },
            });

            const results = await Promise.all(
              confirmed.map(async (tool) => {
                // Skip tools an admin unpublished meanwhile.
                const { count } = await prisma.tool.updateMany({
                  // The checker skips unpublished tools, so a broken flag
                  // left here would never clear; Draft already marks them.
                  data: {
                    isBroken: false,
                    lastCheckedAt: now,
                    publishedAt: null,
                  },
                  where: { id: tool.id, publishedAt: { not: null } },
                });
                if (!count) {
                  return null;
                }

                try {
                  await deleteHybridToolVector(tool.id);
                } catch (error) {
                  // The tool stays hidden; the vector goes on the next
                  // re-index.
                  inngestLogger.stepError(
                    "unpublish-dead-tools",
                    FUNCTION_ID,
                    tool.slug,
                    error
                  );
                }
                return tool;
              })
            );
            const hidden = results.filter((tool) => tool !== null);

            if (hidden.length) {
              revalidatePublicToolCaches("tools");
            }

            const duration = performance.now() - stepStartTime;
            inngestLogger.stepCompleted(
              "unpublish-dead-tools",
              FUNCTION_ID,
              undefined,
              duration
            );
            return hidden;
          } catch (error) {
            inngestLogger.stepError(
              "unpublish-dead-tools",
              FUNCTION_ID,
              undefined,
              error
            );
            throw error;
          }
        });

        if (unpublished.length) {
          inngestLogger.warn(
            "Link checker unpublished tools with broken links",
            {
              functionId: FUNCTION_ID,
              unpublished,
            }
          );
        }
      }

      await step.run("disconnect-from-db", async () => {
        const stepStartTime = performance.now();
        inngestLogger.stepStarted("disconnect-from-db", FUNCTION_ID);

        try {
          const result = await prisma.$disconnect();
          const duration = performance.now() - stepStartTime;
          inngestLogger.stepCompleted(
            "disconnect-from-db",
            FUNCTION_ID,
            undefined,
            duration
          );
          return result;
        } catch (error) {
          inngestLogger.stepError(
            "disconnect-from-db",
            FUNCTION_ID,
            undefined,
            error
          );
          throw error;
        }
      });

      const summary = {
        failedTools,
        fixed: fixedCount,
        newlyBroken: brokenCount,
        totalChecked: total,
        unpublished: unpublished.length,
      };

      if (failedTools.length) {
        inngestLogger.warn("Link checker found broken links", {
          failedTools,
          functionId: FUNCTION_ID,
        });
      }

      inngestLogger.info("Link checker completed", {
        functionId: FUNCTION_ID,
        ...summary,
      });

      const duration = performance.now() - functionStartTime;
      inngestLogger.functionCompleted(
        FUNCTION_ID,
        "cron.link-checker",
        {},
        duration
      );

      return summary;
    } catch (error) {
      const duration = performance.now() - functionStartTime;
      inngestLogger.functionError(
        FUNCTION_ID,
        "cron.link-checker",
        {},
        error,
        duration
      );
      throw error;
    }
  }
);
