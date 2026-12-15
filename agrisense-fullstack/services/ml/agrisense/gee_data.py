"""Google Earth Engine data acquisition.

Builds one dekadal (10-day) panel of zonal statistics per zone:

    optical   Sentinel-2 SR, Cloud Score+ masked  ->  ndvi, ndwi, n_s2 (valid pixel share)
    radar     Sentinel-1 GRD IW                   ->  vv_db, vh_db   (cloud independent)
    rain      CHIRPS daily                        ->  rain_mm        (dekad total)
    climate   ERA5-Land daily aggregates          ->  temp_c, soil_moisture

Imagery is masked to ESA WorldCover cropland first, so wetlands, papyrus and forest on
the Kano Plains do not dilute the crop signal.

NOTE: this module needs an authenticated Earth Engine session and could not be executed
in the build environment. It is written against the public EE Python API; run
`python -m agrisense.gee_data --check` first on a tiny bbox before the full pull.
"""
from __future__ import annotations

import argparse
import logging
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
    """Authenticate (first run, opens a prompt in Colab) and initialise Earth Engine."""
    import ee

    try:
        ee.Initialize(project=project)
    except Exception:  # not authenticated yet
        ee.Authenticate()
        ee.Initialize(project=project)
    return ee


# --------------------------------------------------------------------------- zones
def build_zones(ee, cfg):
    """Return an ee.FeatureCollection of zones.

    Uses the uploaded boundary asset when set, otherwise the bbox. Zones are a regular grid
    (cfg.aoi.grid_size_m). If you have field or plot polygons, upload them as an asset and
    set aoi.asset_id to that asset instead: each feature then becomes a zone and must have a
    string property `zone_id`.
    """
    aoi = cfg["aoi"]
    if aoi.get("asset_id"):
        fc = ee.FeatureCollection(aoi["asset_id"])
        has_ids = fc.first().propertyNames().contains("zone_id")
        if not has_ids.getInfo():
            fc = fc.map(lambda f: f.set("zone_id", ee.String(f.id())))
        return fc

    rect = ee.Geometry.Rectangle(aoi["bbox"])
    proj = ee.Projection(aoi["utm_epsg"])
    grid = rect.coveringGrid(proj, aoi["grid_size_m"])
    return grid.map(lambda f: f.set("zone_id", ee.String("Z").cat(ee.String(f.get("system:index")).replace(",", "_"))))


def cropland_fraction(ee, zones) -> pd.DataFrame:
    wc = ee.ImageCollection(WORLDCOVER).first().select("Map")
    crop = wc.eq(CROPLAND_CLASS).rename("cropland_frac")
    out = crop.reduceRegions(collection=zones, reducer=ee.Reducer.mean(), scale=30)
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


def _dekads(ee, year: int):
    """Server-side list of {start, end, doy_idx} for the 36 dekads of a year."""

    def _make(i):
        i = ee.Number(i)
        month = i.divide(3).floor().add(1)
        d = i.mod(3)
        mstart = ee.Date.fromYMD(year, month, 1)
        start = mstart.advance(d.multiply(10), "day")
        end = ee.Date(ee.Algorithms.If(d.lt(2), start.advance(10, "day"), mstart.advance(1, "month")))
        return ee.Dictionary({"start": start, "end": end, "idx": i.add(1)})

    return ee.List.sequence(0, 35).map(_make)


def fetch_year(ee, zones, year: int, cfg) -> pd.DataFrame:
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

    fcs = ee.FeatureCollection(_dekads(ee, year).map(per_dekad)).flatten()
    cols = ["zone_id", "dekad_start", "dekad_of_year", "ndvi", "ndwi", "n_s2", "vv_db", "vh_db", "rain_mm", "temp_c", "soil_moisture"]
    return _fc_to_df(fcs.select(cols, retainGeometry=False))


def fetch_panel(cfg, years: Iterable[int] | None = None) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Pull the full dekadal panel year by year. Returns (panel, zones)."""
    ee = init_ee(cfg["gee"].get("project"))
    zones = build_zones(ee, cfg)

    zdf = zone_centroids(ee, zones).merge(cropland_fraction(ee, zones), on="zone_id", how="left")
    keep = zdf[zdf["cropland_frac"].fillna(0) >= cfg["aoi"]["min_cropland_fraction"]]
    log.info("%d of %d zones pass the cropland filter", len(keep), len(zdf))
    zones = zones.filter(ee.Filter.inList("zone_id", keep["zone_id"].tolist()))

    y0 = int(cfg["gee"]["start_date"][:4])
    y1 = int(cfg["gee"]["end_date"][:4])
    years = list(years) if years else list(range(y0, y1 + 1))
    parts = []
    for y in years:
        log.info("fetching %d", y)
        parts.append(fetch_year(ee, zones, y, cfg))
    panel = pd.concat(parts, ignore_index=True)
    panel["date"] = pd.to_datetime(panel["dekad_start"])
    panel = panel.drop(columns=["dekad_start"]).sort_values(["zone_id", "date"]).reset_index(drop=True)
    panel = panel[panel["date"] <= pd.Timestamp(cfg["gee"]["end_date"])]
    return panel, keep.reset_index(drop=True)


# --------------------------------------------------------------------------- helpers
def _fc_to_df(fc) -> pd.DataFrame:
    """Server FeatureCollection -> DataFrame (client side, getInfo). Keep chunks < 5000 rows."""
    info = fc.getInfo()
    rows = [f["properties"] for f in info["features"]]
    return pd.DataFrame(rows)


def main():  # pragma: no cover
    ap = argparse.ArgumentParser(description="Earth Engine smoke test / full pull")
    ap.add_argument("--config", default=None)
    ap.add_argument("--check", action="store_true", help="pull a single recent year only")
    args = ap.parse_args()
    from .config import load_config, data_dir

    cfg = load_config(args.config)
    years = [int(cfg["gee"]["end_date"][:4]) - 1] if args.check else None
    panel, zones = fetch_panel(cfg, years)
    out = data_dir(cfg)
    panel.to_csv(out / "panel_raw.csv", index=False)
    zones.to_csv(out / "zones.csv", index=False)
    print(panel.describe(include="all").T)


if __name__ == "__main__":  # pragma: no cover
    main()
