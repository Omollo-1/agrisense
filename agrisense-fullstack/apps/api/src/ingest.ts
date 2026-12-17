import { randomBytes } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { parse as parseCsv } from "csv-parse/sync";
import type { ResultSetHeader } from "mysql2";
import type { Config } from "./config";
import type { Db } from "./db";
import { AuthService } from "./auth";

type Row = Record<string, string>;

function readCsv(dir: string, name: string, required = true): Row[] {
  const p = path.join(dir, name);
  if (!existsSync(p)) {
    if (required) throw new Error(`Missing ${p}. Run the ML pipeline first (npm run ml:synthetic).`);
    return [];
  }
  return parseCsv(readFileSync(p), { columns: true, skip_empty_lines: true, trim: true }) as Row[];
}

const num = (v: string | undefined, def = 0): number => {
  const n = Number(v);
  return v === undefined || v === "" || !Number.isFinite(n) ? def : n;
};
const nullableNum = (v: string | undefined): number | null => {
  const n = Number(v);
  return v === undefined || v === "" || !Number.isFinite(n) ? null : n;
};
const nullableInt = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
};
const day = (v: string | undefined): string => String(v ?? "").slice(0, 10);

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export interface IngestResult {
  runId: number;
  zones: number;
  history: number;
  alerts: number;
  isSynthetic: boolean;
}

/** Replace the dashboard tables with the latest ML pipeline outputs, atomically (all or nothing). */
export async function ingest(db: Db, outputDir: string): Promise<IngestResult> {
  const summary = JSON.parse(readFileSync(path.join(outputDir, "run_summary.json"), "utf8")) as Record<string, unknown>;
  const zones = readCsv(outputDir, "zones.csv");
  const risk = readCsv(outputDir, "risk_latest.csv");
  const history = readCsv(outputDir, "risk_history.csv", false);
  const alerts = readCsv(outputDir, "alerts.csv", false);
  const metrics = readCsv(outputDir, "metrics.csv", false).find((r) => r.method === "model (q50)");

  const dataSource = String(summary.data_source ?? "unknown");
  const isSynthetic = dataSource.toUpperCase().startsWith("SYNTHETIC");
  const zoneIds = new Set(zones.map((z) => z.zone_id));

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    // Child tables first, so foreign keys never block the replace.
    for (const t of ["alerts", "zone_history", "zone_risk", "zones"]) await conn.query(`DELETE FROM ${t}`);

    const [run] = await conn.query<ResultSetHeader>(
      `INSERT INTO model_runs (data_source, is_synthetic, pilot_area, run_at, latest_dekad, forecast_target, n_zones,
                               skill_vs_climatology, interval_coverage_80, event_f1, model_algorithm,
                               training_rows, test_rows, test_rmse, cv_pinball_loss)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        dataSource,
        isSynthetic ? 1 : 0,
        String(summary.pilot_area ?? ""),
        new Date(String(summary.run_at ?? Date.now())),
        day(String(summary.latest_dekad ?? "")),
        day(String(summary.forecast_target ?? "")),
        zones.length,
        nullableNum(metrics?.skill_vs_climatology),
        nullableNum(metrics?.interval_coverage_80),
        nullableNum(metrics?.event_f1),
        String(summary.model_algorithm ?? "unknown"),
        nullableInt(summary.train_rows),
        nullableInt(summary.test_rows),
        nullableNum(metrics?.rmse),
        nullableNum(String(summary.cv_pinball_loss ?? "")),
      ],
    );
    const runId = run.insertId;

    await conn.query("INSERT INTO zones (zone_id, lat, lon, cropland_frac) VALUES ?", [
      zones.map((z) => [z.zone_id, num(z.lat), num(z.lon), Math.min(1, Math.max(0, num(z.cropland_frac)))]),
    ]);

    const riskRows = risk.filter((r) => zoneIds.has(r.zone_id!));
    if (riskRows.length) {
      await conn.query(
        `INSERT INTO zone_risk (zone_id, run_id, obs_date, target_date, risk_class, risk_level, hazard, risk_score, drought_score,
                                flood_score, ndvi_q10, ndvi_q50, ndvi_q90, fc_z, rain_ratio_30) VALUES ?`,
        [
          riskRows.map((r) => [
            r.zone_id, runId, day(r.date), day(r.target_date), r.risk_class, num(r.risk_level), r.hazard || "none", num(r.risk_score),
            num(r.drought_score), num(r.flood_score), num(r.ndvi_q10), num(r.ndvi_q50), num(r.ndvi_q90), num(r.fc_z), num(r.rain_ratio_30),
          ]),
        ],
      );
    }

    // Bulk insert in batches to stay under max_allowed_packet.
    const histRows = history.filter((h) => zoneIds.has(h.zone_id!));
    for (const part of chunk(histRows, 500)) {
      await conn.query("INSERT INTO zone_history (zone_id, obs_date, risk_score, risk_class, ndvi_q50) VALUES ?", [
        part.map((h) => [h.zone_id, day(h.date), num(h.risk_score), h.risk_class, num(h.ndvi_q50)]),
      ]);
    }

    const alertRows = alerts.filter((a) => zoneIds.has(a.zone_id!));
    if (alertRows.length) {
      await conn.query("INSERT INTO alerts (zone_id, risk_class, hazard, risk_score, sms_en, sms_sw) VALUES ?", [
        alertRows.map((a) => [a.zone_id, a.risk_class, a.hazard || "none", num(a.risk_score), a.sms_en, a.sms_sw]),
      ]);
    }

    await conn.commit();
    return { runId, zones: zones.length, history: histRows.length, alerts: alertRows.length, isSynthetic };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/** Local demos only. Generates a random password and returns it once, instead of shipping a known default. */
export async function createDemoUser(db: Db, cfg: Config): Promise<{ email: string; password: string } | null> {
  const email = "demo@agrisense.local";
  const [rows] = await db.query("SELECT id FROM users WHERE email = ?", [email]);
  if ((rows as unknown[]).length) return null;
  const password = `Demo-${randomBytes(6).toString("hex")}9`;
  const svc = new AuthService(db, cfg);
  await db.query("INSERT INTO users (email, full_name, organisation, password_hash) VALUES (?, ?, ?, ?)", [
    email,
    "Demo User",
    "AgriSense demo",
    await svc.hash(password),
  ]);
  return { email, password };
}
