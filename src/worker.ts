import { runWorker } from "./lib/worker";
import { build } from "./lib/build";
runWorker(build).catch(() => {
  console.error("Worker failed to start. Check DATABASE_URL and migrations.");
  process.exitCode = 1;
});
