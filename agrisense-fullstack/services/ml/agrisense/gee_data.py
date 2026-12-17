"""Google Earth Engine data acquisition.

Builds one dekadal (10-day) panel of zonal statistics per zone:

    optical   Sentinel-2 SR, Cloud Score+ masked  ->  ndvi, ndwi, n_s2 (valid pixel share)
    radar     Sentinel-1 GRD IW                   ->  vv_db, vh_db   (cloud independent)
    rain      CHIRPS daily                        ->  rain_mm        (dekad total)
    climate   ERA5-Land daily aggregates          ->  temp_c, soil_moisture

Imagery is masked to ESA WorldCover cropland first, so wetlands, papyrus and forest on
the pilot area do not dilute the crop signal.

Authenticate with `earthengine authenticate` before running. Use `--check` for a one-year
smoke test before the full pull.
"""
from __future__ import annotations

import argparse
import logging
import time
from pathlib import Path
from typing import Iterable

import pandas as pd

log = logging.getLogger("agrisense.gee")

S2 = "COPERNICUS/S2_SR_HARMONIZED"
CSPLUS = "GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED"
S1 = "COPERNICUS/S1_GRD"
CHIRPS = "UCSB-CHG/CHIRPS/DAILY"
ERA5 = "ECMWF/ERA5_LAND/DAILY_AGGR"
WORLDCOVER = "ESA/WorldCover/v200"
CROPLAND_CLASS = 40


def init_ee(project: str | None = None):
    """Initialise Earth Engine using credentials configured outside this process."""
    import ee

    if not project:
        raise ValueError("Set gee.project in config.yaml to your registered Google Cloud project ID.")
    ee.Initialize(project=project)
    return ee


def _grid_zones(ee, geom, aoi):
    proj = ee.Projection(aoi["utm_epsg"])
    grid = geom.coveringGrid(proj, aoi["grid_size_m"])
    return grid.map(lambda f: f.set("zone_id", ee.String("Z").cat(ee.String(f.get("system:index")).replace(",", "_"))))


# --------------------------------------------------------------------------- zones
def build_zones(ee, cfg):
    """Return an ee.FeatureCollection of zones.

    Uses the configured boundary/zone asset when set, otherwise the bbox. Optional
    `aoi.asset_filter` narrows a shared dataset (such as FAO GAUL) by property equality,
    and `aoi.grid_over_asset` subdivides a boundary polygon into a regular `aoi.grid_size_m`
    grid. If you have field or plot polygons, upload them as an asset and set `aoi.asset_id`
    with `grid_over_asset: false`: each feature then becomes a zone with a `zone_id` property.
    """
    aoi = cfg["aoi"]
    if aoi.get("asset_id"):
        fc = ee.FeatureCollection(aoi["asset_id"])
        for field, value in (aoi.get("asset_filter") or {}).items():
            fc = fc.filter(ee.Filter.eq(field, value))
        if aoi.get("grid_over_asset"):
            return _grid_zones(ee, fc.geometry(), aoi)
        has_ids = fc.first().propertyNames().contains("zone_id")
        if not has_ids.getInfo():
            fc = fc.map(lambda f: f.set("zone_id", ee.String(f.id())))
        return fc

    return _grid_zones(ee, ee.Geometry.Rectangle(aoi["bbox"]), aoi)


def cropland_fraction(ee, zones) -> pd.DataFrame:
    wc = ee.ImageCollection(WORLDCOVER).first().select("Map")
    crop = wc.eq(CROPLAND_CLASS).rename("cropland_frac")
    out = crop.reduceRegions(
        collection=zones,
        reducer=ee.Reducer.mean().setOutputs(["cropland_frac"]),
        scale=30,
    )
    return _fc_to_df(out.select(["zone_id", "cropland_frac"], retainGeometry=False))


def zone_centroids(ee, zones) -> pd.DataFrame:
    def _c(f):
        c = f.geometry().centroid(1).coordinates()
        return ee.Feature(None, {"zone_id": f.get("zone_id"), "lon": c.get(0), "lat": c.get(1)})

    return _fc_to_df(zones.map(_c))


# --------------------------------------------------------------------------- composites
def _s2_composite(ee, start, end, region, cs_min: float, crop_mask):
    col = (
        ee.ImageCollection(S2)
        .filterBounds(region)
        .filterDate(start, end)
        .linkCollection(ee.ImageCollection(CSPLUS), ["cs_cdf"])
        .map(lambda im: im.updateMask(im.select("cs_cdf").gte(cs_min)))
    )

    def _idx(im):
        im = im.divide(10000)
        ndvi = im.normalizedDifference(["B8", "B4"]).rename("ndvi")
        ndwi = im.normalizedDifference(["B3", "B8"]).rename("ndwi")
        return ndvi.addBands(ndwi)

    idx = col.map(_idx)
    empty = ee.Image.constant([0, 0]).rename(["ndvi", "ndwi"]).updateMask(ee.Image(0))
    comp = ee.Image(ee.Algorithms.If(idx.size().gt(0), idx.median(), empty))
    valid = ee.Image(ee.Algorithms.If(idx.size().gt(0), idx.select("ndvi").count().gt(0), ee.Image(0))).rename("n_s2")
    out = comp.addBands(valid.toFloat())
    # n_s2 = share of cropland pixels with at least one clear observation in the dekad
    return out.updateMask(crop_mask) if crop_mask is not None else out


def _s1_composite(ee, start, end, region, crop_mask):
    col = (
        ee.ImageCollection(S1)
        .filterBounds(region)
        .filterDate(start, end)
        .filter(ee.Filter.eq("instrumentMode", "IW"))
        .filter(ee.Filter.listContains("transmitterReceiverPolarisation", "VV"))
        .filter(ee.Filter.listContains("transmitterReceiverPolarisation", "VH"))
        .select(["VV", "VH"])
    )
    empty = ee.Image.constant([0, 0]).rename(["VV", "VH"]).updateMask(ee.Image(0))
    comp = ee.Image(ee.Algorithms.If(col.size().gt(0), col.median(), empty)).rename(["vv_db", "vh_db"])
    return comp.updateMask(crop_mask) if crop_mask is not None else comp


def _rain(ee, start, end, region):
    col = ee.ImageCollection(CHIRPS).filterBounds(region).filterDate(start, end)
    empty = ee.Image.constant(0).rename("rain_mm").updateMask(ee.Image(0))
    return ee.Image(ee.Algorithms.If(col.size().gt(0), col.sum().rename("rain_mm"), empty))


def _era5(ee, start, end, region):
    col = ee.ImageCollection(ERA5).filterBounds(region).filterDate(start, end)
    empty = ee.Image.constant([0, 0]).rename(["temp_c", "soil_moisture"]).updateMask(ee.Image(0))

    def _prep(im):
        t = im.select("temperature_2m").subtract(273.15).rename("temp_c")
        sm = im.select("volumetric_soil_water_layer_1").rename("soil_moisture")
        return t.addBands(sm)

    return ee.Image(ee.Algorithms.If(col.size().gt(0), col.map(_prep).mean(), empty))


def _dekad_specs(year: int) -> list[tuple[str, str, int]]:
    """Return (start_iso, end_iso, dekad_of_year) for the 36 dekads of `year`."""
    specs = []
    for i in range(36):
        month = (i // 3) + 1
        d = i % 3
        mstart = pd.Timestamp(year=year, month=month, day=1)
        start = mstart + pd.Timedelta(days=d * 10)
        end = start + pd.Timedelta(days=10) if d < 2 else mstart + pd.DateOffset(months=1)
        specs.append((start.strftime("%Y-%m-%d"), end.strftime("%Y-%m-%d"), i + 1))
    return specs


def _with_ee_retry(fn, retries: int = 4, base_delay: float = 5.0):
    """Retry transient Earth Engine rate-limit (429) errors with backoff."""
    for attempt in range(retries + 1):
        try:
            return fn()
        except Exception as exc:
            if attempt == retries or ("429" not in str(exc) and "Too many concurrent aggregations" not in str(exc)):
                raise
            wait = base_delay * (2**attempt)
            log.warning("Earth Engine busy (%s); retrying in %.0fs", exc, wait)
            time.sleep(wait)


def fetch_year(ee, zones, year: int, cfg, batch_size: int = 3) -> pd.DataFrame:
    g = cfg["gee"]
    region = zones.geometry()
    crop_mask = None
    if cfg["aoi"].get("cropland_only", True):
        wc = ee.ImageCollection(WORLDCOVER).first().select("Map")
        crop_mask = wc.eq(CROPLAND_CLASS)

    def per_dekad(d):
        d = ee.Dictionary(d)
        start, end = ee.Date(d.get("start")), ee.Date(d.get("end"))
        stack = (
            _s2_composite(ee, start, end, region, g["cloud_score_min"], crop_mask)
            .addBands(_s1_composite(ee, start, end, region, crop_mask))
            .addBands(_rain(ee, start, end, region))
            .addBands(_era5(ee, start, end, region))
        )
        stats = stack.reduceRegions(collection=zones, reducer=ee.Reducer.mean(), scale=g["scale_m"], tileScale=4)
        return stats.map(lambda f: f.set({"dekad_start": start.format("YYYY-MM-dd"), "dekad_of_year": d.get("idx")}))

    cols = ["zone_id", "dekad_start", "dekad_of_year", "ndvi", "ndwi", "n_s2", "vv_db", "vh_db", "rain_mm", "temp_c", "soil_moisture"]
    specs = _dekad_specs(year)
    frames = []
    # Batch dekads in small groups so Earth Engine does not reject 36 concurrent reduceRegions calls.
    for offset in range(0, len(specs), batch_size):
        batch = ee.List([{"start": s, "end": e, "idx": idx} for s, e, idx in specs[offset : offset + batch_size]])
        fcs = ee.FeatureCollection(batch.map(per_dekad)).flatten().select(cols, retainGeometry=False)
        df = _with_ee_retry(lambda fcs=fcs: _fc_to_df(fcs))
        if len(df):
            frames.append(df)
    return pd.concat(frames, ignore_index=True) if frames else pd.DataFrame(columns=cols)


def fetch_panel(
    cfg,
    years: Iterable[int] | None = None,
    cache_dir: Path | str | None = None,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Pull the full dekadal panel year by year, optionally caching each year to disk."""
    ee = init_ee(cfg["gee"].get("project"))
    zones = build_zones(ee, cfg)

    zdf = zone_centroids(ee, zones).merge(cropland_fraction(ee, zones), on="zone_id", how="left")
    keep = zdf[zdf["cropland_frac"].fillna(0) >= cfg["aoi"]["min_cropland_fraction"]]
    log.info("%d of %d zones pass the cropland filter", len(keep), len(zdf))
    zones = zones.filter(ee.Filter.inList("zone_id", keep["zone_id"].tolist()))

    y0 = int(cfg["gee"]["start_date"][:4])
    y1 = int(cfg["gee"]["end_date"][:4])
    years = list(years) if years is not None else list(range(y0, y1 + 1))
    years = sorted({int(year) for year in years if y0 <= int(year) <= y1})
    if not years:
        raise ValueError(f"No requested years fall within configured range {y0}–{y1}.")
    cache_path = Path(cache_dir) if cache_dir is not None else None
    if cache_path is not None:
        cache_path.mkdir(parents=True, exist_ok=True)

    parts = []
    for y in years:
        year_file = cache_path / f"panel_{y}.csv" if cache_path is not None else None
        if year_file is not None and year_file.exists():
            log.info("using cached %d (%s)", y, year_file)
            parts.append(pd.read_csv(year_file))
            continue
        log.info("fetching %d", y)
        df = fetch_year(ee, zones, y, cfg)
        if year_file is not None:
            df.to_csv(year_file, index=False)
        parts.append(df)
    panel = pd.concat(parts, ignore_index=True)
    panel["date"] = pd.to_datetime(panel["dekad_start"])
    panel = panel.drop(columns=["dekad_start"]).sort_values(["zone_id", "date"]).reset_index(drop=True)
    panel = panel[panel["date"].between(pd.Timestamp(cfg["gee"]["start_date"]), pd.Timestamp(cfg["gee"]["end_date"]))]
    return panel, keep.reset_index(drop=True)


# --------------------------------------------------------------------------- helpers
def _fc_to_df(fc, chunk_size: int = 4000) -> pd.DataFrame:
    """Download feature properties in bounded chunks rather than one oversized getInfo call."""
    size = int(fc.size().getInfo())
    rows = []
    for offset in range(0, size, chunk_size):
        count = min(chunk_size, size - offset)
        features = fc.toList(count, offset).getInfo()
        rows.extend(feature["properties"] for feature in features)
    return pd.DataFrame(rows)


def main():  # pragma: no cover
    ap = argparse.ArgumentParser(description="Earth Engine smoke test / full pull")
    ap.add_argument("--config", default=None)
    ap.add_argument("--check", action="store_true", help="pull a single recent year only")
    ap.add_argument("--start-year", type=int, default=None, help="override the first year to pull")
    ap.add_argument("--end-year", type=int, default=None, help="override the last year to pull")
    args = ap.parse_args()
    from .config import load_config, data_dir

    cfg = load_config(args.config)
    years = [int(cfg["gee"]["end_date"][:4]) - 1] if args.check else None
    if args.start_year is not None or args.end_year is not None:
        start = args.start_year if args.start_year is not None else int(cfg["gee"]["start_date"][:4])
        end = args.end_year if args.end_year is not None else int(cfg["gee"]["end_date"][:4])
        if start > end:
            ap.error("--start-year must be less than or equal to --end-year")
        years = range(start, end + 1)
    panel, zones = fetch_panel(cfg, years)
    out = data_dir(cfg)
    panel.to_csv(out / "panel_raw.csv", index=False)
    zones.to_csv(out / "zones.csv", index=False)
    print(panel.describe(include="all").T)


if __name__ == "__main__":  # pragma: no cover
    main()
