"""Feature engineering. Everything here is CAUSAL and fitted on the training period only.

Why this matters: the most common way remote-sensing forecasts fool their authors is
leakage, i.e. climatologies, gap-fill models or interpolation that quietly use data from
the period being predicted. Rules enforced in this module:

* climatology (mean, std, min, max per zone and dekad) uses rows <= features.train_end only
* the SAR-to-NDVI gap-fill regression is fitted on rows <= train_end only
* optical gaps are carried forward (never interpolated across the gap), limited to a few dekads
* all rolling windows and lags look backwards only
* targets are optical observations only, never gap-filled values
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.linear_model import Ridge

FEATURE_COLS = [
    "ndvi_f", "anom", "z", "vci",
    "anom_l1", "anom_l2", "anom_l3", "anom_d1", "anom_m3",
    "vh_db", "vv_db", "vh_vv", "vv_drop",
    "rain_10d", "rain_30d", "rain_60d", "rain_ratio_30", "rain_ratio_60",
    "soil_moisture", "sm_anom", "temp_c",
    "clim_mean", "clim_std", "clim_range",
    "clim_mean_tgt", "clim_range_tgt",
    "doy_sin", "doy_cos", "doy_sin_tgt", "doy_cos_tgt",
    "frac_filled",
]


# --------------------------------------------------------------------------- seasons
def season_label(date: pd.Timestamp, cfg) -> str:
    lr0, lr1 = cfg["seasons"]["long_rains"]
    sr0, _ = cfg["seasons"]["short_rains"]
    m = date.month
    if lr0 <= m <= lr1:
        return f"{date.year}-LR"
    year = date.year if m >= sr0 else date.year - 1
    return f"{year}-SR"


# --------------------------------------------------------------------------- helpers
def _circular_smooth(values: np.ndarray, window: int = 3) -> np.ndarray:
    """Smooth a length-36 dekadal profile with a circular moving average (ignores NaN)."""
    n = len(values)
    out = np.full(n, np.nan)
    half = window // 2
    for i in range(n):
        idx = [(i + k) % n for k in range(-half, half + 1)]
        v = values[idx]
        if np.isfinite(v).any():
            out[i] = np.nanmean(v)
    return out


def _climatology(df: pd.DataFrame, col: str, train_mask: pd.Series, stats=("mean", "std", "min", "max")) -> pd.DataFrame:
    """Per zone x dekad climatology from training rows, smoothed circularly."""
    tr = df.loc[train_mask & df[col].notna(), ["zone_id", "dekad_of_year", col]]
    g = tr.groupby(["zone_id", "dekad_of_year"])[col].agg(list(stats)).reset_index()
    zones = df["zone_id"].unique()
    full = pd.MultiIndex.from_product([zones, range(1, 37)], names=["zone_id", "dekad_of_year"]).to_frame(index=False)
    g = full.merge(g, on=["zone_id", "dekad_of_year"], how="left")

    for s in stats:  # smooth per zone, then fill holes from the cross-zone dekad mean
        g[s] = g.groupby("zone_id")[s].transform(lambda x: _circular_smooth(x.to_numpy()))
        dek_mean = g.groupby("dekad_of_year")[s].transform("mean")
        g[s] = g[s].fillna(dek_mean).fillna(g[s].mean())
    return g


def _causal_environment_fill(df: pd.DataFrame, col: str, train_mask: pd.Series) -> pd.DataFrame:
    fallback = f"_{col}_clim"
    climatology = _climatology(df, col, train_mask, stats=("mean",)).rename(columns={"mean": fallback})
    df = df.merge(climatology, on=["zone_id", "dekad_of_year"], how="left")
    df[col] = df.groupby("zone_id")[col].transform(lambda s: s.ffill()).fillna(df[fallback])
    return df.drop(columns=[fallback])


# --------------------------------------------------------------------------- SAR gap fill
def sar_gapfill(df: pd.DataFrame, train_mask: pd.Series) -> pd.Series:
    """Predict NDVI from Sentinel-1 where optical is missing. Fitted on training rows only."""
    out = pd.Series(np.nan, index=df.index)
    feats = pd.DataFrame({"vh": df["vh_db"], "vv": df["vv_db"], "vh_vv": df["vh_db"] - df["vv_db"]})
    ok = feats.notna().all(axis=1)

    fit_rows = train_mask & df["ndvi"].notna() & ok
    pooled = None
    if fit_rows.sum() >= 40:
        pooled = Ridge(alpha=1.0).fit(feats[fit_rows], df.loc[fit_rows, "ndvi"])

    for _, idx in df.groupby("zone_id").groups.items():
        idx = pd.Index(idx)
        fr = fit_rows.loc[idx]
        model = pooled
        if fr.sum() >= 40:
            model = Ridge(alpha=1.0).fit(feats.loc[idx][fr], df.loc[idx][fr]["ndvi"])
        if model is None:
            continue
        need = df.loc[idx, "ndvi"].isna() & ok.loc[idx]
        if need.any():
            out.loc[need[need].index] = np.clip(model.predict(feats.loc[need[need].index]), 0.05, 0.95)
    return out


# --------------------------------------------------------------------------- main entry
def build_features(panel: pd.DataFrame, cfg, horizon: int | None = None) -> pd.DataFrame:
    """Return the modelling table: one row per zone x dekad with features and targets."""
    fc = cfg["features"]
    h = int(horizon if horizon is not None else cfg["model"]["horizon_dekads"])
    train_end = pd.Timestamp(fc["train_end"])

    df = panel.copy()
    df["date"] = pd.to_datetime(df["date"])
    df = df.sort_values(["zone_id", "date"]).reset_index(drop=True)
    if "dekad_of_year" not in df:
        df["dekad_of_year"] = ((df["date"].dt.month - 1) * 3 + np.minimum((df["date"].dt.day - 1) // 10, 2) + 1)
    df["dekad_of_year"] = df["dekad_of_year"].astype(int)
    train = df["date"] <= train_end

    # 1. Optical + SAR-assisted NDVI, then causal carry-forward.
    df["ndvi_sar"] = sar_gapfill(df, train) if fc.get("sar_gapfill", True) else np.nan
    df["ndvi_obs_sar"] = df["ndvi"].fillna(df["ndvi_sar"])
    df["ndvi_ffill"] = df.groupby("zone_id")["ndvi_obs_sar"].transform(lambda s: s.ffill(limit=int(fc["max_ffill_dekads"])))

    # 2. Climatology from training rows only (use optical + SAR-filled values for coverage).
    clim = _climatology(df, "ndvi_obs_sar", train)
    clim = clim.rename(columns={"mean": "clim_mean", "std": "clim_std", "min": "clim_min", "max": "clim_max"})
    df = df.merge(clim, on=["zone_id", "dekad_of_year"], how="left")

    df["ndvi_f"] = df["ndvi_ffill"].fillna(df["clim_mean"])
    df["ndvi_src"] = np.select(
        [df["ndvi"].notna(), df["ndvi_sar"].notna(), df["ndvi_ffill"].notna()],
        ["optical", "sar_fill", "carried"],
        default="climatology",
    )
    df["frac_filled"] = (
        (df["ndvi_src"] != "optical").astype(float).groupby(df["zone_id"]).transform(lambda s: s.rolling(3, min_periods=1).mean())
    )
    std = df["clim_std"].clip(lower=float(fc["min_std"]))
    df["anom"] = df["ndvi_f"] - df["clim_mean"]
    df["z"] = df["anom"] / std
    df["clim_range"] = (df["clim_max"] - df["clim_min"]).clip(lower=0.05)
    df["vci"] = ((df["ndvi_f"] - df["clim_min"]) / df["clim_range"]).clip(0, 1)

    # 3. Rainfall, soil moisture, temperature (causal windows; climatology from training rows).
    g = df.groupby("zone_id")
    df["rain_mm"] = g["rain_mm"].transform(lambda s: s.ffill().fillna(0.0))
    g = df.groupby("zone_id")
    df["rain_10d"] = df["rain_mm"]
    df["rain_30d"] = g["rain_mm"].transform(lambda s: s.rolling(3, min_periods=1).sum())
    df["rain_60d"] = g["rain_mm"].transform(lambda s: s.rolling(6, min_periods=1).sum())
    for w in ("30d", "60d"):
        c = _climatology(df, f"rain_{w}", train, stats=("mean",)).rename(columns={"mean": f"_rclim_{w}"})
        df = df.merge(c, on=["zone_id", "dekad_of_year"], how="left")
        df[f"rain_ratio_{w[:2]}"] = df[f"rain_{w}"] / df[f"_rclim_{w}"].clip(lower=5.0)
    df = _causal_environment_fill(df, "soil_moisture", train)
    smc = _climatology(df, "soil_moisture", train, stats=("mean",)).rename(columns={"mean": "_smclim"})
    df = df.merge(smc, on=["zone_id", "dekad_of_year"], how="left")
    df["sm_anom"] = df["soil_moisture"] - df["_smclim"]
    df = _causal_environment_fill(df, "temp_c", train)

    # 4. Radar features. vv_drop compares to the PREVIOUS six dekads (shifted, so no self-reference).
    df["vv_db"] = df.groupby("zone_id")["vv_db"].transform(lambda s: s.ffill(limit=1))
    df["vh_db"] = df.groupby("zone_id")["vh_db"].transform(lambda s: s.ffill(limit=1))
    df["vh_vv"] = df["vh_db"] - df["vv_db"]
    vv_med = df.groupby("zone_id")["vv_db"].transform(lambda s: s.shift(1).rolling(6, min_periods=3).median())
    df["vv_drop"] = (df["vv_db"] - vv_med).fillna(0.0)

    # 5. Lags of the anomaly (backward only).
    g = df.groupby("zone_id")
    for k in (1, 2, 3):
        df[f"anom_l{k}"] = g["anom"].shift(k)
    df["anom_d1"] = df["anom"] - df["anom_l1"]
    df["anom_m3"] = g["anom"].transform(lambda s: s.rolling(3, min_periods=1).mean())
    for c in ("anom_l1", "anom_l2", "anom_l3", "anom_d1"):
        df[c] = df[c].fillna(0.0)

    # 6. Seasonality of the current and target dekad.
    ang = 2 * np.pi * (df["dekad_of_year"] - 1) / 36
    df["doy_sin"], df["doy_cos"] = np.sin(ang), np.cos(ang)
    g = df.groupby("zone_id")
    df["target_date"] = g["date"].shift(-h)
    for c in ("clim_mean", "clim_range", "clim_min", "clim_max", "clim_std", "dekad_of_year"):
        df[f"{c}_tgt"] = g[c].shift(-h)
    # For the newest rows the target dekad is in the future; derive its climatology by lookup.
    miss = df["dekad_of_year_tgt"].isna()
    df.loc[miss, "dekad_of_year_tgt"] = ((df.loc[miss, "dekad_of_year"] - 1 + h) % 36) + 1
    lookup = clim.set_index(["zone_id", "dekad_of_year"])
    keys = pd.MultiIndex.from_arrays([df.loc[miss, "zone_id"], df.loc[miss, "dekad_of_year_tgt"].astype(int)])
    for src, dst in (("clim_mean", "clim_mean_tgt"), ("clim_std", "clim_std_tgt"), ("clim_min", "clim_min_tgt"), ("clim_max", "clim_max_tgt")):
        df.loc[miss, dst] = lookup[src].reindex(keys).to_numpy()
    df["clim_range_tgt"] = (df["clim_max_tgt"] - df["clim_min_tgt"]).clip(lower=0.05)
    ang_t = 2 * np.pi * (df["dekad_of_year_tgt"].astype(float) - 1) / 36
    df["doy_sin_tgt"], df["doy_cos_tgt"] = np.sin(ang_t), np.cos(ang_t)
    df.loc[df["target_date"].isna(), "target_date"] = df.loc[df["target_date"].isna(), "date"] + pd.Timedelta(days=10 * h)

    # 7. Targets: OPTICAL observations only, expressed as an anomaly for the target dekad.
    y_obs = g["ndvi"].shift(-h)
    df["y_ndvi"] = y_obs
    df["y_anom"] = y_obs - df["clim_mean_tgt"]

    df["season"] = df["date"].map(lambda d: season_label(d, cfg))
    df["is_train_period"] = df["date"] <= train_end
    return df.drop(columns=[c for c in df.columns if c.startswith("_")]).reset_index(drop=True)
