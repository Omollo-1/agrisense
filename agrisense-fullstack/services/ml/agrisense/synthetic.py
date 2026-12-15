"""Synthetic data generator, used ONLY to test the pipeline offline.

It mimics the structure of the Earth Engine panel (same column names, cloud gaps in the
wet season, flood events visible in radar, a bimodal rainfall regime) so every downstream
module can be exercised end to end. Results on this data say NOTHING about real skill:
real validation requires the Earth Engine panel and the ground-truth survey.
"""
from __future__ import annotations

import numpy as np
import pandas as pd


def dekad_starts(start: str, end: str) -> pd.DatetimeIndex:
    days = []
    for ts in pd.period_range(start, end, freq="M"):
        for d in (1, 11, 21):
            days.append(pd.Timestamp(ts.year, ts.month, d))
    out = pd.DatetimeIndex(days)
    return out[(out >= pd.Timestamp(start)) & (out <= pd.Timestamp(end))]


def dekad_of_year(dates: pd.Series | pd.DatetimeIndex) -> np.ndarray:
    d = pd.DatetimeIndex(dates)
    return ((d.month - 1) * 3 + np.minimum((d.day - 1) // 10, 2) + 1).to_numpy()


def make_synthetic(
    n_zones: int = 12,
    start: str = "2018-01-01",
    end: str = "2026-11-30",
    seed: int = 7,
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Return (panel, zones, survey)."""
    rng = np.random.default_rng(seed)
    dates = dekad_starts(start, end)
    doy = dekad_of_year(dates)
    T = len(dates)

    # --- zones on a small grid near the Kano Plains (coordinates are illustrative only)
    cols = int(np.ceil(np.sqrt(n_zones)))
    zones = pd.DataFrame(
        {
            "zone_id": [f"Z{i:03d}" for i in range(n_zones)],
            "lon": [34.88 + 0.02 * (i % cols) for i in range(n_zones)],
            "lat": [-0.20 + 0.02 * (i // cols) for i in range(n_zones)],
            "cropland_frac": rng.uniform(0.3, 0.95, n_zones).round(2),
        }
    )

    # --- shared weather: bimodal seasonal rainfall with year-to-year wet/dry anomalies
    years = np.array([d.year for d in dates])
    uniq = np.unique(years)
    year_factor = dict(zip(uniq, rng.normal(1.0, 0.28, len(uniq)).clip(0.45, 1.7)))
    seasonal = (
        12
        + 38 * np.exp(-0.5 * ((doy - 11) / 3.2) ** 2)  # long rains peak ~ April
        + 26 * np.exp(-0.5 * ((doy - 29) / 3.0) ** 2)  # short rains peak ~ October
    )
    shock = np.array([year_factor[y] for y in years])
    rain_base = seasonal * shock * rng.gamma(4.0, 0.25, T)  # mm per dekad, regional
    temp_base = 23.5 + 1.5 * np.sin(2 * np.pi * (doy - 6) / 36) + rng.normal(0, 0.3, T)

    frames = []
    for zi, z in zones.iterrows():
        amp = rng.uniform(0.28, 0.42)
        base = rng.uniform(0.18, 0.28)
        zone_rain = rain_base * rng.uniform(0.85, 1.15) * rng.gamma(30, 1 / 30, T)

        # Vegetation responds to rain accumulated over the previous ~30-40 days.
        accum = pd.Series(zone_rain).rolling(4, min_periods=1).sum().to_numpy()
        clim_accum = pd.Series(accum).groupby(doy).transform("mean").to_numpy()
        water_signal = np.tanh((accum - 0.55 * clim_accum) / (0.6 * clim_accum.mean()))
        green = base + amp * (0.5 + 0.5 * water_signal)

        # Persistent stress: slow AR(1) deviation that makes anomalies forecastable.
        ar = np.zeros(T)
        for t in range(1, T):
            ar[t] = 0.82 * ar[t - 1] + rng.normal(0, 0.025)
        ndvi_true = np.clip(green + ar, 0.08, 0.92)

        # Flood events: sparse, tied to very wet dekads in the wet season.
        wet = zone_rain > np.quantile(zone_rain, 0.96)
        flood = wet & np.isin(doy, [8, 9, 10, 11, 12, 28, 29, 30, 31])
        ndvi_true = np.where(flood, ndvi_true * 0.7, ndvi_true)

        # Optical clouds: much more frequent in the wet season.
        p_cloud = np.where(np.isin(doy, [8, 9, 10, 11, 12, 13, 14, 27, 28, 29, 30, 31, 32]), 0.55, 0.12)
        cloudy = rng.random(T) < p_cloud
        ndvi_obs = ndvi_true + rng.normal(0, 0.02, T)
        ndvi_obs = np.where(cloudy, np.nan, ndvi_obs)
        ndwi_obs = np.where(cloudy, np.nan, 0.45 - 0.9 * ndvi_true + rng.normal(0, 0.03, T))

        # Radar: VH tracks biomass, VV drops sharply under standing water.
        vh = -19.0 + 8.5 * ndvi_true + rng.normal(0, 0.6, T)
        vv = -12.0 + 4.0 * ndvi_true + rng.normal(0, 0.6, T)
        vv = np.where(flood, vv - rng.uniform(5.5, 8.0, T), vv)

        soil = 0.18 + 0.17 * np.tanh(accum / (clim_accum.mean() * 1.4)) + rng.normal(0, 0.01, T)

        frames.append(
            pd.DataFrame(
                {
                    "zone_id": z["zone_id"],
                    "date": dates,
                    "dekad_of_year": doy,
                    "ndvi": ndvi_obs,
                    "ndwi": ndwi_obs,
                    "n_s2": np.where(cloudy, 0.0, rng.uniform(0.5, 1.0, T)),
                    "vv_db": vv,
                    "vh_db": vh,
                    "rain_mm": zone_rain,
                    "temp_c": temp_base + rng.normal(0, 0.2),
                    "soil_moisture": soil,
                    "_ndvi_true": ndvi_true,
                    "_flood": flood,
                }
            )
        )
    panel = pd.concat(frames, ignore_index=True)

    survey = _make_survey(panel, zones, rng)
    return panel, zones, survey


def _season_label(date: pd.Timestamp) -> str:
    """Long rains Mar-Aug, short rains Sep-Feb (label = year the season started)."""
    m = date.month
    if 3 <= m <= 8:
        return f"{date.year}-LR"
    y = date.year if m >= 9 else date.year - 1
    return f"{y}-SR"


def _make_survey(panel: pd.DataFrame, zones: pd.DataFrame, rng) -> pd.DataFrame:
    """Fake farmer survey: loss tied (noisily) to the true seasonal greenness shortfall."""
    p = panel.copy()
    p["season"] = p["date"].map(_season_label)
    clim = p.groupby(["zone_id", "dekad_of_year"])["_ndvi_true"].transform("mean")
    p["_anom"] = p["_ndvi_true"] - clim
    agg = p.groupby(["zone_id", "season"]).agg(anom=("_anom", "mean"), flood=("_flood", "sum")).reset_index()
    rows = []
    for _, r in agg.iterrows():
        for k in range(int(rng.integers(3, 7))):  # 3-6 surveyed plots per zone-season
            loss = 100 * (np.clip(-r["anom"] * 5.0, 0, 1) * 0.8 + 0.12 * (r["flood"] > 0)) + rng.normal(0, 9)
            loss = float(np.clip(loss, 0, 100))
            cause = "flood" if r["flood"] > 0 and loss > 25 else ("drought" if loss > 25 else "none")
            rows.append(
                {
                    "plot_id": f"{r['zone_id']}-P{k}",
                    "zone_id": r["zone_id"],
                    "season": r["season"],
                    "loss_pct": round(loss, 1),
                    "cause": cause,
                }
            )
    return pd.DataFrame(rows)
