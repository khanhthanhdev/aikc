import { connection } from "next/server";
import { getRealtime } from "../_lib/queries";

/** Polled by the realtime card. proxy.ts guards it, as it does every /admin page. */
export async function GET(): Promise<Response> {
  await connection();

  const realtime = await getRealtime();

  return Response.json(realtime, {
    headers: { "Cache-Control": "private, no-store" },
    status: realtime.at ? 200 : 503,
  });
}
