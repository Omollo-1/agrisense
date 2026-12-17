import { Router } from "express";
import { z } from "zod";
import type { RowDataPacket } from "mysql2";
import {
  RISK_CLASSES,
  type AlertMessage,
  type DashboardSummary,
  type HistoryPoint,
  type ModelRun,
  type RiskClass,
  type ZoneRisk,
} from "@agrisense/shared";
import type { AuthService } from "../auth";
import { requireAuth } from "../auth";
import type { Db } from "../db";
import { HttpError, parse } from "../errors";

const ZONE_SELECT = `
  SELECT z.zone_id, z.lat, z.lon, z.cropland_frac,
         r.risk_class, r.risk_level, r.hazard, r.risk_score, r.drought_score, r.flood_score,
         r.ndvi_q10, r.ndvi_q50, r.ndvi_q90, r.fc_z, r.rain_ratio_30, r.obs_date, r.target_date
  FROM zones z JOIN zone_risk r ON r.zone_id = z.zone_id`;

function toZone(r: RowDataPacket): ZoneRisk {
  return {
    zoneId: r.zone_id,
    lat: r.lat,
    lon: r.lon,
    croplandFrac: r.cropland_frac,
    riskClass: r.risk_class,
    riskLevel: r.risk_level,
    hazard: r.hazard,
    riskScore: r.risk_score,
    droughtScore: r.drought_score,
    floodScore: r.flood_score,
    ndviQ10: r.ndvi_q10,
    ndviQ50: r.ndvi_q50,
    ndviQ90: r.ndvi_q90,
    fcZ: r.fc_z,
    rainRatio30: r.rain_ratio_30,
    obsDate: r.obs_date,
    targetDate: r.target_date,
  };
}

function toRun(r: RowDataPacket): ModelRun {
  return {
    id: r.id,
    dataSource: r.data_source,
    isSynthetic: Boolean(r.is_synthetic),
    pilotArea: r.pilot_area,
    runAt: (r.run_at as Date).toISOString(),
    latestDekad: r.latest_dekad,
    forecastTarget: r.forecast_target,
    nZones: r.n_zones,
    modelAlgorithm: r.model_algorithm,
    trainingRows: r.training_rows,
    testRows: r.test_rows,
    testRmse: r.test_rmse,
    cvPinballLoss: r.cv_pinball_loss,
    skillVsClimatology: r.skill_vs_climatology,
    intervalCoverage80: r.interval_coverage_80,
    eventF1: r.event_f1,
  };
}

const historyQuery = z.object({ limit: z.coerce.number().int().min(1).max(400).default(60) });

export function dashboardRoutes(db: Db, auth: AuthService): Router {
  const r = Router();
  r.use(requireAuth(auth));

  r.get("/summary", async (_req, res) => {
    const [runs] = await db.query<RowDataPacket[]>("SELECT * FROM model_runs ORDER BY id DESC LIMIT 1");
    const [counts] = await db.query<RowDataPacket[]>("SELECT risk_class, COUNT(*) AS n FROM zone_risk GROUP BY risk_class");
    const [alertRows] = await db.query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM alerts");
    const [zoneRows] = await db.query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM zones");
    const [top] = await db.query<RowDataPacket[]>(`${ZONE_SELECT} ORDER BY r.risk_score DESC, z.zone_id LIMIT 5`);

    const riskCounts = Object.fromEntries(RISK_CLASSES.map((c) => [c, 0])) as Record<RiskClass, number>;
    for (const c of counts) riskCounts[c.risk_class as RiskClass] = Number(c.n);

    const body: DashboardSummary = {
      run: runs[0] ? toRun(runs[0]) : null,
      riskCounts,
      alertCount: Number(alertRows[0]?.n ?? 0),
      zoneCount: Number(zoneRows[0]?.n ?? 0),
      topZones: top.map(toZone),
    };
    res.json(body);
  });

  r.get("/zones", async (_req, res) => {
    const [rows] = await db.query<RowDataPacket[]>(`${ZONE_SELECT} ORDER BY r.risk_score DESC, z.zone_id`);
    res.json(rows.map(toZone));
  });

  r.get("/zones/:zoneId/history", async (req, res) => {
    const { limit } = parse(historyQuery, req.query);
    const zoneId = String(req.params.zoneId);
    const [found] = await db.query<RowDataPacket[]>("SELECT 1 FROM zones WHERE zone_id = ?", [zoneId]);
    if (found.length === 0) throw new HttpError(404, "zone_not_found", "That zone does not exist.");
    const [rows] = await db.query<RowDataPacket[]>(
      "SELECT obs_date, risk_score, risk_class, ndvi_q50 FROM zone_history WHERE zone_id = ? ORDER BY obs_date DESC LIMIT ?",
      [zoneId, limit],
    );
    const points: HistoryPoint[] = rows
      .map((p) => ({ obsDate: p.obs_date as string, riskScore: p.risk_score as number, riskClass: p.risk_class as RiskClass, ndviQ50: p.ndvi_q50 as number }))
      .reverse();
    res.json(points);
  });

  r.get("/alerts", async (_req, res) => {
    const [rows] = await db.query<RowDataPacket[]>("SELECT * FROM alerts ORDER BY risk_score DESC, zone_id");
    const out: AlertMessage[] = rows.map((a) => ({
      zoneId: a.zone_id,
      riskClass: a.risk_class,
      hazard: a.hazard,
      riskScore: a.risk_score,
      smsEn: a.sms_en,
      smsSw: a.sms_sw,
    }));
    res.json(out);
  });

  return r;
}
