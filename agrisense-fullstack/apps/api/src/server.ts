import { createApp } from "./app";
import { loadConfig } from "./config";
import { createPool } from "./db";
import { migrate } from "./migrations";

async function main() {
  const cfg = loadConfig();
  const db = createPool(cfg);

  // Applying pending migrations at start-up keeps a fresh Azure environment self-contained.
  // For multi-instance production, run `npm run migrate` as a pipeline step and set RUN_MIGRATIONS=0.
  if (process.env.RUN_MIGRATIONS !== "0") {
    const applied = await migrate(db);
    if (applied.length) console.log(`[db] applied migrations: ${applied.join(", ")}`);
  }

  const app = createApp(cfg, db);
  const server = app.listen(cfg.PORT, () => console.log(`[api] listening on :${cfg.PORT} (${cfg.NODE_ENV})`));

  const shutdown = (signal: string) => {
    console.log(`[api] ${signal} received, shutting down`);
    server.close(() => {
      void db.end().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((err) => {
  console.error("[api] failed to start:", err instanceof Error ? err.message : err);
  process.exit(1);
});
