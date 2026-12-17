import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Express } from "express";
import type { Db } from "../src/db";
import { ingest } from "../src/ingest";
import { goodUser, seedDashboard, setup } from "./helpers";

let app: Express;
let db: Db;
let auth: { Authorization: string };
let sentCodes: Array<{ email: string; code: string }>;

async function registerAndSignIn(target: Express, codes: Array<{ email: string; code: string }>) {
  const started = await request(target).post("/api/auth/register").send(goodUser);
  expect(started.status).toBe(202);
  const code = codes.filter((item) => item.email === goodUser.email).slice(-1)[0]!.code;
  const verified = await request(target).post("/api/auth/verify-email").send({ email: goodUser.email, code });
  expect(verified.status).toBe(200);
  const signedIn = await request(target).post("/api/auth/login").send(goodUser);
  expect(signedIn.status).toBe(200);
  return signedIn.body.token as string;
}

beforeAll(async () => {
  ({ app, db, sentCodes } = await setup());
  await seedDashboard(db);
  auth = { Authorization: `Bearer ${await registerAndSignIn(app, sentCodes)}` };
});
afterAll(async () => {
  await db.end();
});

describe("dashboard access control", () => {
  it.each(["/summary", "/zones", "/zones/Z000/history", "/alerts"])("%s requires sign-in", async (p) => {
    expect((await request(app).get(`/api/dashboard${p}`)).status).toBe(401);
  });
});

describe("dashboard data", () => {
  it("summary reports counts, run info (incl. the synthetic flag) and the riskiest zones first", async () => {
    const res = await request(app).get("/api/dashboard/summary").set(auth);
    expect(res.status).toBe(200);
    expect(res.body.riskCounts).toEqual({ Normal: 1, Watch: 1, Alert: 0, Severe: 1 });
    expect(res.body.zoneCount).toBe(3);
    expect(res.body.alertCount).toBe(2);
    expect(res.body.run).toMatchObject({ isSynthetic: true, pilotArea: "Synthetic demo area", latestDekad: "2026-11-21", skillVsClimatology: 0.2 });
    expect(res.body.topZones[0]).toMatchObject({ zoneId: "Z000", riskClass: "Severe" });
  });

  it("zones are typed numbers (not strings) and sorted by risk", async () => {
    const res = await request(app).get("/api/dashboard/zones").set(auth);
    expect(res.body.map((z: { zoneId: string }) => z.zoneId)).toEqual(["Z000", "Z001", "Z002"]);
    expect(typeof res.body[0].riskScore).toBe("number");
    expect(typeof res.body[0].lat).toBe("number");
    expect(res.body[0].targetDate).toBe("2026-12-21");
  });

  it("history is chronological and respects limit", async () => {
    const res = await request(app).get("/api/dashboard/zones/Z000/history?limit=2").set(auth);
    expect(res.body.map((p: { obsDate: string }) => p.obsDate)).toEqual(["2026-11-01", "2026-11-11"]);
  });

  it("history rejects bad limits and unknown zones", async () => {
    expect((await request(app).get("/api/dashboard/zones/Z000/history?limit=-5").set(auth)).status).toBe(422);
    expect((await request(app).get("/api/dashboard/zones/Z000/history?limit=abc").set(auth)).status).toBe(422);
    expect((await request(app).get("/api/dashboard/zones/NOPE/history").set(auth)).status).toBe(404);
    expect((await request(app).get(`/api/dashboard/zones/${encodeURIComponent("Z000' OR '1'='1")}/history`).set(auth)).status).toBe(404);
  });

  it("alerts include both languages", async () => {
    const res = await request(app).get("/api/dashboard/alerts").set(auth);
    expect(res.body[0]).toMatchObject({ zoneId: "Z000", smsSw: "AgriSense Z000: Hatari kubwa" });
  });
});

describe("empty database", () => {
  it("summary works before any data is ingested", async () => {
    const s = await setup();
    try {
      const token = await registerAndSignIn(s.app, s.sentCodes);
      const res = await request(s.app).get("/api/dashboard/summary").set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ run: null, zoneCount: 0, alertCount: 0, topZones: [] });
    } finally {
      await s.db.end();
      ({ app, db, sentCodes } = await setup());
    }
  });
});

describe("ingest", () => {
  const write = (dir: string, name: string, text: string) => writeFileSync(path.join(dir, name), text);

  function fixture(): string {
    const dir = mkdtempSync(path.join(tmpdir(), "ingest-"));
    write(dir, "run_summary.json", JSON.stringify({
      data_source: "Google Earth Engine", pilot_area: "Kericho County", run_at: "2026-12-05T08:00:00",
      latest_dekad: "2026-11-21", forecast_target: "2026-12-21", model_algorithm: "xgboost",
      train_rows: 1200, test_rows: 300, cv_pinball_loss: 0.04,
    }));
    write(dir, "zones.csv", "zone_id,lon,lat,cropland_frac\nA1,34.9,-0.2,0.7\nA2,34.91,-0.2,0.5\n");
    const head = "zone_id,date,target_date,risk_class,risk_level,hazard,risk_score,drought_score,flood_score,ndvi_q10,ndvi_q50,ndvi_q90,fc_z,rain_ratio_30\n";
    write(dir, "risk_latest.csv", head + "A1,2026-11-21,2026-12-21,Alert,2,drought,0.6,0.6,0.1,0.3,0.4,0.5,-1.5,0.5\nA2,2026-11-21,2026-12-21,Normal,0,none,0.1,0.1,0,0.5,0.6,0.7,0.2,1\n");
    write(dir, "risk_history.csv", "zone_id,date,risk_score,risk_class,ndvi_q50\nA1,2026-11-11,0.4,Watch,0.45\nA1,2026-11-21,0.6,Alert,0.4\nGHOST,2026-11-21,0.6,Alert,0.4\n");
    write(dir, "alerts.csv", "zone_id,risk_class,hazard,risk_score,sms_en,sms_sw,whatsapp_en\nA1,Alert,drought,0.6,hello,habari,hi\nGHOST,Alert,drought,0.6,x,y,z\n");
    write(dir, "metrics.csv", "method,rmse,skill_vs_climatology,interval_coverage_80,event_f1\nmodel (q50),0.05,0.18,0.9,\nclimatology,0.06,,,\n");
    return dir;
  }

  it("loads a run, marks real data as not synthetic, skips rows for unknown zones and tolerates blank metrics", async () => {
    // Each test owns its state: the previous describe rebuilt the schema.
    const token = await registerAndSignIn(app, sentCodes);
    const r = await ingest(db, fixture());
    expect(r).toMatchObject({ zones: 2, history: 2, alerts: 1, isSynthetic: false });
    const sum = await request(app).get("/api/dashboard/summary").set("Authorization", `Bearer ${token}`);
    expect(sum.body.run).toMatchObject({
      isSynthetic: false, dataSource: "Google Earth Engine", pilotArea: "Kericho County",
      modelAlgorithm: "xgboost", trainingRows: 1200, testRows: 300, testRmse: 0.05,
      cvPinballLoss: 0.04, skillVsClimatology: 0.18, eventF1: null,
    });
    expect(sum.body.riskCounts).toEqual({ Normal: 1, Watch: 0, Alert: 1, Severe: 0 });
  });

  it("is atomic: a bad file leaves the previous data untouched", async () => {
    await ingest(db, fixture()); // known-good state: 2 zones
    const dir = fixture();
    write(dir, "risk_latest.csv", "zone_id,date,target_date,risk_class,risk_level,hazard,risk_score,drought_score,flood_score,ndvi_q10,ndvi_q50,ndvi_q90,fc_z,rain_ratio_30\nA1,2026-11-21,2026-12-21,NotAClass,2,drought,0.6,0.6,0.1,0.3,0.4,0.5,-1.5,0.5\n");
    await expect(ingest(db, dir)).rejects.toThrow();
    const [rows] = await db.query("SELECT COUNT(*) AS n FROM zones");
    expect((rows as { n: number }[])[0]!.n).toBe(2); // still the previous good load
  });

  it("fails clearly when the ML outputs are missing", async () => {
    await expect(ingest(db, mkdtempSync(path.join(tmpdir(), "empty-")))).rejects.toThrow();
  });
});
