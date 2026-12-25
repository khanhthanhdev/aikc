"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { Realtime } from "../_lib/queries";

const REFRESH_MS = 60_000;

/** The reports read every page view in the period, so rerun them rarely. */
const REPORTS_REFRESH_MS = 15 * 60_000;

/**
 * Polls the realtime numbers every minute while the tab is visible, and
 * re-renders the whole page once its reports are 15 minutes old. A failed poll
 * keeps the last numbers; the next one tries again.
 */
export const useRealtime = (initial: Realtime): Realtime => {
  const router = useRouter();
  const [polled, setPolled] = useState(initial);
  const { at: renderedAt } = initial;

  useEffect(() => {
    // A poll can outlast this effect: the admin left the page, or new reports
    // arrived. Its answer must not refresh anything then.
    let isActive = true;

    const poll = async () => {
      if (document.visibilityState !== "visible") {
        return;
      }

      // AbortSignal.timeout() would be shorter, but Safari 15.4 lacks it
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REFRESH_MS);

      try {
        const response = await fetch("/admin/analytics/realtime", {
          signal: controller.signal,
        });

        if (!isActive) {
          return;
        }

        // Signed out or blocked: let the router follow to the login page
        if (response.redirected) {
          router.refresh();
          return;
        }
        if (!response.ok) {
          return;
        }

        const next: Realtime = await response.json();
        if (!isActive) {
          return;
        }
        setPolled(next);

        // Only after a good poll, so an outage never replaces the reports
        if (next.at - renderedAt >= REPORTS_REFRESH_MS) {
          router.refresh();
        }
      } catch {
        // Offline or timed out
      } finally {
        clearTimeout(timeout);
      }
    };

    const timer = setInterval(poll, REFRESH_MS);
    return () => {
      isActive = false;
      clearInterval(timer);
    };
  }, [router, renderedAt]);

  return polled.at > renderedAt ? polled : initial;
};
