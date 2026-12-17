import json
import os
import sys
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
warnings.filterwarnings("ignore")

from agrisense import alerts as A  # noqa: E402
from agrisense import gee_data as G  # noqa: E402
from agrisense import risk as R  # noqa: E402
from agrisense import validate_survey as V  # noqa: E402
from agrisense.config import load_config  # noqa: E402
from agrisense.features import FEATURE_COLS, build_features  # noqa: E402
from agrisense.model import split_train_test  # noqa: E402
from agrisense.synthetic import make_synthetic  # noqa: E402
from run_pipeline import run  # noqa: E402


@pytest.fixture(scope="session")
def cfg_fast(tmp_path_factory):
    base = tmp_path_factory.mktemp("agrisense")
    return load_config(overrides={
        "project": {"output_dir": str(base / "out"), "data_dir": str(base / "data")},
        "model": {"optuna_trials": 2},
    })


@pytest.fixture(scope="session")
def synth():
    return make_synthetic(n_zones=10)


@pytest.fixture(scope="session")
def pipeline(cfg_fast):
    summary = run(cfg_fast, mode="synthetic", tune=True, n_zones=10)
    return summary, Path(cfg_fast["project"]["output_dir"])


# ------------------------------------------------------------------ leakage and causality
def _perturb_after(panel, cutoff):
    p = panel.copy()
    m = p["date"] > pd.Timestamp(cutoff)
    rng = np.random.default_rng(0)
    for c in ("ndvi", "ndwi", "vv_db", "vh_db", "rain_mm", "soil_moisture", "temp_c"):
        p.loc[m, c] = rng.normal(0.5, 5.0, m.sum()) if c != "ndvi" else rng.uniform(0.0, 1.0, m.sum())
    return p


def _same(a, b, cutoff):
    ra = a[a["date"] <= pd.Timestamp(cutoff)].reset_index(drop=True)
    rb = b[b["date"] <= pd.Timestamp(cutoff)].reset_index(drop=True)
    pd.testing.assert_frame_equal(ra[FEATURE_COLS], rb[FEATURE_COLS], check_exact=False, rtol=1e-9, atol=1e-9)


def test_no_leakage_from_after_train_end(cfg_fast, synth):
    panel = synth[0]
    cutoff = cfg_fast["features"]["train_end"]
    f1 = build_features(panel, cfg_fast)
    f2 = build_features(_perturb_after(panel, cutoff), cfg_fast)
    _same(f1, f2, cutoff)  # climatology and SAR gap-fill must not see post-train data


def test_features_are_causal_in_test_period(cfg_fast, synth):
    panel = synth[0]
    cutoff = "2025-06-01"
    f1 = build_features(panel, cfg_fast)
    f2 = build_features(_perturb_after(panel, cutoff), cfg_fast)
    _same(f1, f2, cutoff)  # lags, rolling windows and carry-forward must look backwards only


def test_missing_environmental_features_do_not_backfill_from_the_future(cfg_fast, synth):
    panel = synth[0].copy()
    cutoff = pd.Timestamp("2025-06-01")
    missing = panel["date"].between("2025-01-01", cutoff)
    panel.loc[missing, ["soil_moisture", "temp_c"]] = np.nan
    changed = panel.copy()
    future = changed["date"] > cutoff
    changed.loc[future, "soil_moisture"] = 0.9
    changed.loc[future, "temp_c"] = 40.0

    f1 = build_features(panel, cfg_fast)
    f2 = build_features(changed, cfg_fast)
    _same(f1, f2, cutoff)


def test_carry_forward_path_is_causal(cfg_fast, synth):
    """With SAR fill off, optical gaps are bridged only by the carry-forward step. That path must also be causal."""
    cfg = load_config(overrides={"features": {"sar_gapfill": False}})
    panel = synth[0]
    for cutoff in ("2025-06-01", "2025-10-11"):
        f1 = build_features(panel, cfg)
        f2 = build_features(_perturb_after(panel, cutoff), cfg)
        _same(f1, f2, cutoff)
        assert (f1["ndvi_src"] == "carried").sum() > 50  # the path under test really is exercised


def test_train_test_embargo(cfg_fast, synth):
    df = build_features(synth[0], cfg_fast)
    train, test = split_train_test(df, cfg_fast)
    ts = pd.Timestamp(cfg_fast["model"]["test_start"])
    assert (train["target_date"] < ts).all()
    assert (test["date"] >= ts).all()
    assert len(train) > 1000 and len(test) > 200


# ------------------------------------------------------------------ pipeline outputs
def test_pipeline_outputs_and_skill(pipeline):
    summary, out = pipeline
    assert summary["model_algorithm"] in summary["cv_scores"]
    assert summary["model_algorithm"] == min(summary["cv_scores"], key=summary["cv_scores"].get)
    for f in ("risk_latest.csv", "forecast_latest.csv", "alerts.csv", "metrics.csv", "season_index.csv",
              "webmap.html", "REPORT.md", "model.joblib", "run_summary.json", "class_reliability.csv"):
        assert (out / f).exists(), f
    m = pd.read_csv(out / "metrics.csv").set_index("method")
    assert m.loc["model (q50)", "rmse"] < m.loc["climatology", "rmse"]
    assert m.loc["model (q50)", "rmse"] < m.loc["persistence", "rmse"]
    cov = m.loc["model (q50)", "interval_coverage_80"]
    assert 0.75 <= cov <= 0.99, f"coverage {cov}"
    assert "SYNTHETIC" in (out / "REPORT.md").read_text()
    assert "SYNTHETIC" in (out / "webmap.html").read_text()


def test_gee_feature_download_is_chunked():
    rows = [{"properties": {"zone_id": f"Z{i}"}} for i in range(5)]

    class Value:
        def __init__(self, value):
            self.value = value

        def getInfo(self):
            return self.value

    class FeatureCollection:
        def __init__(self):
            self.calls = []

        def size(self):
            return Value(len(rows))

        def toList(self, count, offset):
            self.calls.append((count, offset))
            return Value(rows[offset : offset + count])

    fc = FeatureCollection()
    frame = G._fc_to_df(fc, chunk_size=2)
    assert frame["zone_id"].tolist() == [f"Z{i}" for i in range(5)]
    assert fc.calls == [(2, 0), (2, 2), (1, 4)]


def test_build_zones_filters_and_grids_asset():
    calls = []

    class FakeFeature:
        def __init__(self, idx):
            self.idx = idx
            self.props = {}

        def get(self, key):
            return self.idx if key == "system:index" else self.props.get(key)

        def set(self, key, val):
            self.props[key] = val
            return self

    class FakeGrid:
        def map(self, fn):
            return [fn(FakeFeature("1,2")) for _ in range(1)]

    class FakeGeom:
        def coveringGrid(self, proj, size_m):
            calls.append(("coveringGrid", proj, size_m))
            return FakeGrid()

    class FakeCollection:
        def __init__(self, asset_id):
            calls.append(("FeatureCollection", asset_id))

        def filter(self, flt):
            calls.append(("filter", flt))
            return self

        def geometry(self):
            return FakeGeom()

    class FakeStr:
        def __init__(self, val):
            self.val = str(val)

        def replace(self, old, new):
            return FakeStr(self.val.replace(old, new))

        def cat(self, other):
            return FakeStr(self.val + str(other.val))

        def __str__(self):
            return self.val

    class FakeEE:
        class Filter:
            @staticmethod
            def eq(field, value):
                return (field, value)

        FeatureCollection = FakeCollection
        Projection = staticmethod(lambda epsg: ("proj", epsg))
        String = FakeStr

    cfg = {
        "aoi": {
            "asset_id": "FAO/GAUL/2015/level2",
            "asset_filter": {"ADM0_NAME": "Kenya", "ADM2_NAME": "Kericho"},
            "grid_over_asset": True,
            "utm_epsg": "EPSG:32736",
            "grid_size_m": 5000,
            "bbox": [0, 0, 1, 1],
        }
    }
    zones = G.build_zones(FakeEE, cfg)
    assert str(zones[0].props["zone_id"]) == "Z1_2"
    assert ("FeatureCollection", "FAO/GAUL/2015/level2") in calls
    assert ("filter", ("ADM0_NAME", "Kenya")) in calls
    assert ("filter", ("ADM2_NAME", "Kericho")) in calls
    assert ("coveringGrid", ("proj", "EPSG:32736"), 5000) in calls


def test_risk_classes_are_informative(pipeline):
    _, out = pipeline
    rel = pd.read_csv(out / "class_reliability.csv").set_index("risk_class")
    assert rel.loc["Severe", "observed_dry_down_rate"] > rel.loc["Normal", "observed_dry_down_rate"]
    risk = pd.read_csv(out / "risk_history.csv")
    assert risk["risk_class"].value_counts(normalize=True).get("Normal", 0) > 0.25  # no alert fatigue


def test_forecast_bands_ordered(pipeline):
    _, out = pipeline
    f = pd.read_csv(out / "forecast_latest.csv")
    assert (f["ndvi_q10"] <= f["ndvi_q50"]).all() and (f["ndvi_q50"] <= f["ndvi_q90"]).all()
    assert f[["ndvi_q10", "ndvi_q50", "ndvi_q90"]].min().min() >= 0 and f[["ndvi_q10", "ndvi_q50", "ndvi_q90"]].max().max() <= 1


# ------------------------------------------------------------------ risk rules
def _row(**kw):
    base = dict(zone_id=["Z1"], date=[pd.Timestamp("2026-06-01")], target_date=[pd.Timestamp("2026-07-01")], ndvi_f=[0.6], z=[0.0], vci=[0.6],
                vv_db=[-11.0], vv_drop=[0.0], rain_ratio_30=[1.0], ndvi_src=["optical"], ndvi_q10=[0.5], ndvi_q50=[0.6], ndvi_q90=[0.7],
                fc_anom=[0.0], fc_z=[0.0], fc_vci=[0.6], fc_vci_low=[0.45])
    base.update({k: [v] for k, v in kw.items()})
    df = pd.DataFrame(base)
    return df[["zone_id", "date", "ndvi_f", "z", "vci", "vv_db", "vv_drop", "rain_ratio_30", "ndvi_src"]], df[
        ["zone_id", "date", "target_date", "ndvi_q10", "ndvi_q50", "ndvi_q90", "fc_anom", "fc_z", "fc_vci", "fc_vci_low"]]


def test_risk_normal_drought_flood(cfg_fast):
    out = lambda **kw: R.score_risk(*_row(**kw), cfg_fast).iloc[0]
    assert out()["risk_class"] == "Normal"
    d = out(fc_vci=0.05, fc_vci_low=0.0, fc_z=-2.5, rain_ratio_30=0.3)
    assert d["risk_class"] == "Severe" and d["hazard"] == "drought"
    f = out(vv_db=-21.0, vv_drop=-8.0, rain_ratio_30=2.0)
    assert f["hazard"] == "flood" and f["risk_class"] in ("Alert", "Severe") and bool(f["flood_flag"])
    # a wide uncertainty band alone must NOT raise an alarm
    assert out(fc_vci_low=0.0)["risk_class"] == "Normal"


def test_alert_messages_fit_sms(pipeline, cfg_fast):
    _, out = pipeline
    msgs = pd.read_csv(out / "alerts.csv")
    assert len(msgs) > 0
    assert msgs["sms_en"].str.len().max() <= 160 and msgs["sms_sw"].str.len().max() <= 160
    assert msgs["sms_sw"].str.contains("hadi").all()


# ------------------------------------------------------------------ survey validation
def test_survey_validation_detects_signal(pipeline, cfg_fast, synth):
    _, out = pipeline
    sidx = pd.read_csv(out / "season_index.csv")
    summary, trig, zs = V.validate(synth[2], sidx, cfg_fast)
    assert summary["auc_drought_index"] > 0.85
    assert summary["spearman_zone_season"] > 0.3
    assert trig["hit_rate"].between(0, 1).all()


def test_survey_validation_noise_has_no_signal(pipeline, cfg_fast, synth):
    _, out = pipeline
    sidx = pd.read_csv(out / "season_index.csv")
    s = synth[2].copy()
    s["loss_pct"] = np.random.default_rng(1).uniform(0, 100, len(s))  # shuffled truth
    summary, _, _ = V.validate(s, sidx, cfg_fast)
    assert abs(summary["spearman_zone_season"]) < 0.25  # the validator must not hallucinate skill


def test_assign_zones_nearest(synth):
    zones = synth[1]
    s = pd.DataFrame({"plot_id": ["a", "b"], "lat": [zones.lat[0] + 0.001, zones.lat[3] - 0.001], "lon": [zones.lon[0], zones.lon[3] + 0.001]})
    got = V.assign_zones(s, zones)
    assert list(got["zone_id"]) == [zones.zone_id[0], zones.zone_id[3]]


def test_xlsform_builds(tmp_path):
    import importlib.util
    import openpyxl
    spec = importlib.util.spec_from_file_location("bx", ROOT / "survey" / "build_xlsform.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    mod.OUT = tmp_path / "f.xlsx"
    mod.main()
    wb = openpyxl.load_workbook(mod.OUT)
    assert {"survey", "choices", "settings"} <= set(wb.sheetnames)


# ------------------------------------------------------------------ API and dashboard
def test_api(pipeline, monkeypatch):
    from fastapi.testclient import TestClient

    _, out = pipeline
    monkeypatch.setenv("AGRISENSE_OUTPUT_DIR", str(out))
    monkeypatch.delenv("AGRISENSE_API_KEY", raising=False)
    from agrisense.api import app

    c = TestClient(app)
    assert c.get("/health").json()["status"] == "ok"
    zones = c.get("/zones").json()
    assert len(zones) == 10
    zid = zones[0]["zone_id"]
    assert c.get(f"/risk/{zid}").json()["latest"]["zone_id"] == zid
    assert "ndvi_q50" in c.get(f"/forecast/{zid}").json()
    assert c.get("/risk/latest?min_class=Alert").status_code == 200
    assert c.get("/risk/latest?min_class=Bogus").status_code == 422
    assert c.get("/risk/NOPE").status_code == 404
    assert c.get("/alerts?lang=sw").status_code == 200
    assert "forecast_metrics" in c.get("/metrics").json()

    monkeypatch.setenv("AGRISENSE_API_KEY", "secret")
    assert c.get("/zones").status_code == 401
    assert c.get("/zones", headers={"X-API-Key": "secret"}).status_code == 200
    assert c.get("/health").status_code == 200  # health stays open for uptime checks


def test_dashboard_renders(pipeline, monkeypatch):
    from streamlit.testing.v1 import AppTest

    _, out = pipeline
    monkeypatch.setenv("AGRISENSE_OUTPUT_DIR", str(out))
    at = AppTest.from_file(str(ROOT / "app" / "dashboard.py"), default_timeout=60).run()
    assert not at.exception, at.exception
