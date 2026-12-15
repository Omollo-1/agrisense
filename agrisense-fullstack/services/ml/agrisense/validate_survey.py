"""Validate satellite risk indices against the farmer ground-truth survey.

This is the module that turns a demo into evidence. It answers the only question an insurer
or programme evaluator really asks: when the index says a season was bad, did farmers lose
yield, and how often does it miss or cry wolf (basis risk)?

Survey columns expected (from the KoboToolbox form in survey/): plot_id, season, loss_pct,
cause, and either zone_id or lat/lon so plots can be matched to zones.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy.stats import spearmanr
from sklearn.metrics import roc_auc_score


def haversine_km(lat1, lon1, lat2, lon2):
    r = 6371.0
    p1, p2 = np.radians(lat1), np.radians(lat2)
    dphi, dl = p2 - p1, np.radians(lon2) - np.radians(lon1)
    a = np.sin(dphi / 2) ** 2 + np.cos(p1) * np.cos(p2) * np.sin(dl / 2) ** 2
    return 2 * r * np.arcsin(np.sqrt(a))


def assign_zones(survey: pd.DataFrame, zones: pd.DataFrame, max_km: float = 2.0) -> pd.DataFrame:
    """Match plots to the nearest zone centroid when the survey only has coordinates."""
    s = survey.copy()
    if "zone_id" in s.columns and s["zone_id"].notna().all():
        return s
    d = haversine_km(s["lat"].to_numpy()[:, None], s["lon"].to_numpy()[:, None], zones["lat"].to_numpy()[None, :], zones["lon"].to_numpy()[None, :])
    j = d.argmin(axis=1)
    s["zone_id"] = zones["zone_id"].to_numpy()[j]
    s["dist_km"] = d[np.arange(len(s)), j]
    return s[s["dist_km"] <= max_km].drop(columns="dist_km")


def validate(survey: pd.DataFrame, season_idx: pd.DataFrame, cfg) -> tuple[dict, pd.DataFrame, pd.DataFrame]:
    """Return (summary metrics, trigger table, joined zone-season table)."""
    thr = float(cfg["seasons"]["loss_threshold_pct"])
    si = season_idx[season_idx["complete"]]
    plot = survey.merge(si, on=["zone_id", "season"], how="inner")
    if plot.empty:
        raise ValueError("No survey rows matched a complete zone-season. Check zone_id and season labels (e.g. 2026-LR).")

    zs = (
        plot.groupby(["zone_id", "season"])
        .agg(mean_loss=("loss_pct", "mean"), n_plots=("plot_id", "nunique"), mean_z=("mean_z", "first"), cum_anom=("cum_anom", "first"),
             min_vci=("min_vci", "first"), flood_dekads=("flood_dekads", "first"), frac_z_below_m1=("frac_z_below_m1", "first"),
             flood_cause_share=("cause", lambda s: float((s == "flood").mean())))
        .reset_index()
    )
    zs["damaging"] = zs["mean_loss"] >= thr

    summary = {
        "n_plots": int(len(plot)),
        "n_zone_seasons": int(len(zs)),
        "damaging_rate": float(zs["damaging"].mean()),
        "spearman_plot_level": _spear(plot["mean_z"], -plot["loss_pct"]),
        "spearman_zone_season": _spear(zs["mean_z"], -zs["mean_loss"]),
        "auc_drought_index": _auc(zs["damaging"], -zs["mean_z"]),
        "auc_min_vci": _auc(zs["damaging"], -zs["min_vci"]),
        "auc_frac_dry_dekads": _auc(zs["damaging"], zs["frac_z_below_m1"]),
    }
    flood_truth = plot.assign(f=(plot["cause"] == "flood"))
    summary["auc_flood_detection_plot_level"] = _auc(flood_truth["f"], flood_truth["flood_dekads"])
    summary["reliability"] = "indicative only (fewer than 30 zone-seasons)" if len(zs) < 30 else "adequate sample for a first calibration"

    # Trigger analysis for the seasonal index: sweep thresholds on mean_z.
    rows = []
    for t in np.arange(-1.5, 0.51, 0.1):
        trig = zs["mean_z"] <= t
        dmg = zs["damaging"]
        hit = float((trig & dmg).sum() / dmg.sum()) if dmg.sum() else np.nan
        fa = float((trig & ~dmg).sum() / (~dmg).sum()) if (~dmg).sum() else np.nan
        rows.append({"trigger_mean_z": round(float(t), 2), "hit_rate": hit, "false_alarm_rate": fa,
                     "missed_damaging_share": 1 - hit if hit == hit else np.nan, "youden_j": hit - fa if hit == hit and fa == fa else np.nan,
                     "share_triggered": float(trig.mean())})
    trig_df = pd.DataFrame(rows)
    if trig_df["youden_j"].notna().any():
        best = trig_df.loc[trig_df["youden_j"].idxmax()]
        summary["best_trigger_mean_z"] = float(best["trigger_mean_z"])
        summary["best_trigger_hit_rate"] = float(best["hit_rate"])
        summary["best_trigger_false_alarm_rate"] = float(best["false_alarm_rate"])
    return summary, trig_df, zs


def _spear(a, b):
    a, b = np.asarray(a, float), np.asarray(b, float)
    ok = np.isfinite(a) & np.isfinite(b)
    if ok.sum() < 5 or np.nanstd(a[ok]) == 0 or np.nanstd(b[ok]) == 0:
        return float("nan")
    return float(spearmanr(a[ok], b[ok]).statistic)


def _auc(truth, score):
    t = np.asarray(truth, bool)
    s = np.asarray(score, float)
    ok = np.isfinite(s)
    if t[ok].all() or (~t[ok]).all() or ok.sum() < 5:
        return float("nan")
    return float(roc_auc_score(t[ok], s[ok]))
