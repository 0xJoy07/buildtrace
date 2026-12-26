import { setTimeout as sleep } from "node:timers/promises";
import { tick } from "@/features/jobs/jobs";
import { cleanup } from "@/lib/storage";
import { pool } from "@/db";

export async function runWorker(processJob: Parameters<typeof tick>[0]) {
  if (!process.env.DATABASE_URL) throw Error("DATABASE_URL required");
  let stopping = false;
  for (const signal of ["SIGTERM", "SIGINT"])
    process.once(signal, () => {
      stopping = true;
    });
  let nextCleanup = 0;
  while (!stopping) {
    try {
      if (process.env.RETENTION_DAYS && Date.now() > nextCleanup) {
        nextCleanup = Date.now() + 3600000;
        await cleanup(Number(process.env.RETENTION_DAYS));
      }
      if (!(await tick(processJob))) await sleep(2000);
    } catch {
      console.error(
        "Worker lost a lease or could not access storage. Retrying.",
      );
      await sleep(5000);
    }
  }
  await pool.end();
}
