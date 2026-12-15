"""Transparent, rule-based hazard scoring and season-level indices.

The rules are deliberately simple and explainable. They are a calibration target, not a black
box: validate_survey.py tells you how well they match what farmers actually lost, and the
thresholds in config.yaml are meant to be tuned against that survey.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

CLASSES = ["Normal", "Watch", "Alert", "Severe"]


def flood_flag(df: pd.DataFrame, cfg) -> pd.Series:
    """Open-water-like radar backscatter AND a sharp drop versus the zone's recent median."""
    f = cfg["risk"]["flood"]
    return (df["vv_db"] < float(f["vv_abs_db"])) & (df["vv_drop"] < float(f["vv_drop_db"]))


def _clip01(x):
    return np.clip(x, 0.0, 1.0)


def drought_score(vci: pd.Series, z: pd.Series, rain_ratio: pd.Series, cfg) -> pd.Series:
    d = cfg["risk"]["drought"]
    s_vci = _clip01((float(d["vci_ref"]) - vci) / float(d["vci_ref"]))
    s_z = _clip01(-z / float(d["z_ref"]))
    s_rain = _clip01((1.0 - rain_ratio) / float(d["rain_deficit_ref"]))
    return float(d["vci_weight"]) * s_vci + float(d["z_weight"]) * s_z + float(d["rain_weight"]) * s_rain


def flood_score(df: pd.DataFrame, cfg) -> pd.Series:
    f = cfg["risk"]["flood"]
    drop_ref = abs(float(f["vv_drop_db"]))
    s_drop = _clip01(-df["vv_drop"] / (2 * drop_ref))
    s_abs = _clip01((float(f["vv_abs_db"]) - df["vv_db"]) / 6.0)
    s_rain = _clip01((df["rain_ratio_30"] - 1.0) / float(f["rain_ratio_ref"]))
    raw = 0.5 * s_drop + 0.3 * s_abs + 0.2 * s_rain
    return raw * np.where(flood_flag(df, cfg), 1.0, 0.4)


def classify(score: pd.Series, cfg) -> pd.Series:
    edges = cfg["risk"]["class_edges"]
    idx = np.digitize(score.to_numpy(), edges)
    return pd.Series(np.array(CLASSES)[idx], index=score.index)


def score_risk(feat: pd.DataFrame, fc: pd.DataFrame, cfg) -> pd.DataFrame:
    """Combine current observations (feat) with the 30-day forecast (fc) into one risk row per zone x dekad."""
    m = feat[["zone_id", "date", "ndvi_f", "z", "vci", "vv_db", "vv_drop", "rain_ratio_30", "ndvi_src"]].merge(
        fc, on=["zone_id", "date"], how="inner"
    )
    m["drought_score"] = drought_score(m["fc_vci"], m["fc_z"], m["rain_ratio_30"], cfg).round(3)
    m["flood_score"] = flood_score(m, cfg).round(3)
    m["flood_flag"] = flood_flag(m, cfg)
    m["risk_score"] = np.maximum(m["drought_score"], m["flood_score"])
    m["hazard"] = np.where(m["risk_score"] < cfg["risk"]["class_edges"][0], "none", np.where(m["flood_score"] > m["drought_score"], "flood", "drought"))
    m["risk_class"] = classify(m["risk_score"], cfg)
    # Downside flag: the pessimistic (q10) forecast is very poor AND the central forecast is already
    # below normal. Requiring both stops a wide uncertainty band, on its own, from raising alarms.
    m["downside_flag"] = (m["fc_vci_low"] < float(cfg["risk"]["downside_vci"])) & (m["fc_z"] <= float(cfg["risk"].get("downside_min_negative_z", -0.5)))
    bump = m["downside_flag"] & (m["risk_class"] == "Normal")
    m.loc[bump, "risk_class"] = "Watch"
    m.loc[bump & (m["hazard"] == "none"), "hazard"] = "drought"
    m["risk_level"] = m["risk_class"].map({c: i for i, c in enumerate(CLASSES)})
    return m


def latest_risk(feat: pd.DataFrame, fc: pd.DataFrame, cfg) -> pd.DataFrame:
    """Risk for the most recent dekad of each zone."""
    last = feat.groupby("zone_id")["date"].transform("max") == feat["date"]
    return score_risk(feat[last], fc, cfg).reset_index(drop=True)


def class_reliability(risk_hist: pd.DataFrame, feat: pd.DataFrame) -> pd.DataFrame:
    """Out-of-sample check: how often did an optical-observed dry-down (z <= -1) actually follow each class?

    A usable early-warning system shows a clearly rising event rate from Normal up to Severe.
    """
    if risk_hist.empty:
        return pd.DataFrame()
    t = feat.loc[feat["ndvi_src"] == "optical", ["zone_id", "date", "z"]].rename(columns={"date": "target_date", "z": "z_target"})
    m = risk_hist.merge(t, on=["zone_id", "target_date"], how="inner")
    m["dry_down"] = m["z_target"] <= -1.0
    out = (
        m.groupby("risk_class")
        .agg(n=("dry_down", "size"), observed_dry_down_rate=("dry_down", "mean"), mean_observed_z=("z_target", "mean"))
        .reindex(CLASSES)
        .dropna(how="all")
        .reset_index()
    )
    out["base_rate"] = float(m["dry_down"].mean())
    return out


def season_index(feat: pd.DataFrame, cfg) -> pd.DataFrame:
    """Season-level, insurance-style indices from observed greenness and radar flood detections."""
    d = feat.copy()
    d["_flood"] = flood_flag(d, cfg)
    g = d.groupby(["zone_id", "season"])
    out = g.agg(
        n_dekads=("date", "size"),
        season_start=("date", "min"),
        season_end=("date", "max"),
        mean_z=("z", "mean"),
        mean_anom=("anom", "mean"),
        cum_anom=("anom", "sum"),
        min_vci=("vci", "min"),
        mean_vci=("vci", "mean"),
        flood_dekads=("_flood", "sum"),
        optical_share=("ndvi_src", lambda s: float((s == "optical").mean())),
    ).reset_index()
    out["frac_z_below_m1"] = g["z"].apply(lambda s: float((s <= -1).mean())).to_numpy()
    out["complete"] = out["n_dekads"] >= 15
    return out
