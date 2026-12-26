import { runWorker } from "@/features/jobs/worker";
import { build } from "@/features/jobs/build";
runWorker(build).catch(() => {
  console.error("Worker failed to start. Check DATABASE_URL and migrations.");
  process.exitCode = 1;
});
