import type { Express } from "express";
import { createApp } from "../src/app";
import { loadConfig, type Config } from "../src/config";
import { createPool, type Db } from "../src/db";
import { migrate } from "../src/migrations";

export function testConfig(over: Record<string, string> = {}): Config {
  return loadConfig({
    NODE_ENV: "test",
    DB_HOST: process.env.TEST_DB_HOST ?? "127.0.0.1",
    DB_PORT: process.env.TEST_DB_PORT ?? "3306",
    DB_USER: process.env.TEST_DB_USER ?? "agrisense",
    DB_PASSWORD: process.env.TEST_DB_PASSWORD ?? "agrisense_dev_pw",
    DB_NAME: process.env.TEST_DB_NAME ?? "agrisense_test",
    JWT_SECRET: "test-secret-test-secret-test-secret-0123456789",
    BCRYPT_COST: "4", // fast hashing in tests only
    RATE_LIMIT_ENABLED: "false",
    ...over,
  });
}

export async function freshDb(cfg: Config): Promise<Db> {
  const db = createPool(cfg);
  await db.query("SET FOREIGN_KEY_CHECKS = 0");
  const [rows] = await db.query("SHOW TABLES");
  for (const r of rows as Record<string, string>[]) await db.query(`DROP TABLE IF EXISTS \`${Object.values(r)[0]}\``);
  await db.query("SET FOREIGN_KEY_CHECKS = 1");
  await migrate(db);
  return db;
}

export async function setup(over: Record<string, string> = {}): Promise<{
  app: Express;
  db: Db;
  cfg: Config;
  sentCodes: Array<{ email: string; code: string }>;
}> {
  const cfg = testConfig(over);
  const db = await freshDb(cfg);
  const sentCodes: Array<{ email: string; code: string }> = [];
  const app = createApp(cfg, db, {
    sendVerificationCode: async (email, code) => {
      sentCodes.push({ email, code });
    },
  });
  return { app, db, cfg, sentCodes };
}

export const goodUser = { fullName: "Jerry Otana", email: "jerry@example.com", password: "correct-horse-9" };

/** Insert a tiny, known dashboard dataset. */
export async function seedDashboard(db: Db): Promise<void> {
  await db.query(
    "INSERT INTO model_runs (data_source, is_synthetic, pilot_area, run_at, latest_dekad, forecast_target, n_zones, skill_vs_climatology, interval_coverage_80, event_f1) VALUES (?,?,?,?,?,?,?,?,?,?)",
    ["SYNTHETIC (pipeline test only)", 1, "Synthetic demo area", new Date("2026-12-01T10:00:00Z"), "2026-11-21", "2026-12-21", 3, 0.2, 0.95, 0.45],
  );
  await db.query("INSERT INTO zones (zone_id, lat, lon, cropland_frac) VALUES ('Z000',-0.2,34.9,0.8),('Z001',-0.2,34.92,0.6),('Z002',-0.18,34.9,0.5)");
  await db.query(
    `INSERT INTO zone_risk (zone_id, run_id, obs_date, target_date, risk_class, risk_level, hazard, risk_score, drought_score, flood_score,
                            ndvi_q10, ndvi_q50, ndvi_q90, fc_z, rain_ratio_30) VALUES
     ('Z000',1,'2026-11-21','2026-12-21','Severe',3,'drought',0.81,0.81,0.1,0.2,0.3,0.4,-2.1,0.4),
     ('Z001',1,'2026-11-21','2026-12-21','Watch',1,'flood',0.30,0.1,0.30,0.4,0.5,0.6,-0.2,1.6),
     ('Z002',1,'2026-11-21','2026-12-21','Normal',0,'none',0.05,0.05,0.0,0.5,0.6,0.7,0.3,1.0)`,
  );
  await db.query(
    `INSERT INTO zone_history (zone_id, obs_date, risk_score, risk_class, ndvi_q50) VALUES
     ('Z000','2026-10-21',0.2,'Normal',0.5),('Z000','2026-11-01',0.5,'Alert',0.4),('Z000','2026-11-11',0.81,'Severe',0.3)`,
  );
  await db.query(
    "INSERT INTO alerts (zone_id, risk_class, hazard, risk_score, sms_en, sms_sw) VALUES ('Z000','Severe','drought',0.81,'AgriSense Z000: Severe','AgriSense Z000: Hatari kubwa'),('Z001','Watch','flood',0.30,'AgriSense Z001: Watch','AgriSense Z001: Angalizo')",
  );
}
