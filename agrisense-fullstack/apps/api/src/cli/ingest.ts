import path from "node:path";
import { loadConfig } from "../config";
import { createPool } from "../db";
import { createDemoUser, ingest } from "../ingest";
import { migrate } from "../migrations";

const cfg = loadConfig();
const db = createPool(cfg);
const dir = path.resolve(process.argv[2] ?? cfg.ML_OUTPUT_DIR);

(async () => {
  await migrate(db);
  const r = await ingest(db, dir);
  console.log(`Loaded run #${r.runId}: ${r.zones} zones, ${r.history} history rows, ${r.alerts} alerts${r.isSynthetic ? "  (SYNTHETIC data)" : ""}`);
  if (cfg.SEED_DEMO_USER) {
    const demo = await createDemoUser(db, cfg);
    if (demo) console.log(`Demo user created (shown once): ${demo.email}  /  ${demo.password}`);
  }
})()
  .catch((err) => {
    console.error("Ingest failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => void db.end());
