import { loadConfig } from "../config";
import { createPool } from "../db";
import { migrate } from "../migrations";

const cfg = loadConfig();
const db = createPool(cfg);
migrate(db)
  .then((applied) => console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date."))
  .catch((err) => {
    console.error("Migration failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => void db.end());
