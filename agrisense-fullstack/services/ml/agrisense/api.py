"""FastAPI service exposing the latest AgriSense outputs.

    uvicorn agrisense.api:app --host 0.0.0.0 --port 8000

Environment variables
    AGRISENSE_OUTPUT_DIR   folder with the pipeline outputs (default: ./outputs)
    AGRISENSE_API_KEY      if set, every data endpoint requires header  X-API-Key: <value>

The API only READS pipeline outputs. Re-run the pipeline (weekly or per dekad) to refresh them.
"""
from __future__ import annotations

import json
import os
from pathlib import Path

import pandas as pd
from fastapi import Depends, FastAPI, Header, HTTPException, Query

from .risk import CLASSES

app = FastAPI(title="AgriSense Kenya API", version="2.0.0",
              description="Field-level crop stress and flood early warning for the West Kano pilot.")


def _out_dir() -> Path:
    return Path(os.environ.get("AGRISENSE_OUTPUT_DIR", Path(__file__).resolve().parent.parent / "outputs"))


def _auth(x_api_key: str | None = Header(default=None)):
    key = os.environ.get("AGRISENSE_API_KEY")
    if key and x_api_key != key:
        raise HTTPException(status_code=401, detail="Missing or invalid API key")


def _read(name: str) -> pd.DataFrame:
    p = _out_dir() / name
    if not p.exists():
        raise HTTPException(status_code=503, detail=f"{name} not found. Run the pipeline first.")
    return pd.read_csv(p)


def _records(df: pd.DataFrame) -> list[dict]:
    return json.loads(df.to_json(orient="records", date_format="iso"))


@app.get("/health")
def health():
    p = _out_dir() / "run_summary.json"
    if not p.exists():
        return {"status": "no_data", "detail": "pipeline has not been run"}
    s = json.loads(p.read_text())
    return {"status": "ok", "data_source": s.get("data_source"), "latest_dekad": s.get("latest_dekad"),
            "forecast_target": s.get("forecast_target"), "run_at": s.get("run_at"), "n_zones": s.get("n_zones")}


@app.get("/zones", dependencies=[Depends(_auth)])
def zones():
    z = _read("zones.csv")
    r = _read("risk_latest.csv")[["zone_id", "risk_class", "hazard", "risk_score"]]
    return _records(z.merge(r, on="zone_id", how="left"))


@app.get("/risk/latest", dependencies=[Depends(_auth)])
def risk_latest(min_class: str = Query("Normal", description="Normal | Watch | Alert | Severe")):
    if min_class not in CLASSES:
        raise HTTPException(status_code=422, detail=f"min_class must be one of {CLASSES}")
    r = _read("risk_latest.csv")
    r = r[r["risk_level"] >= CLASSES.index(min_class)].sort_values("risk_score", ascending=False)
    return _records(r)


@app.get("/risk/{zone_id}", dependencies=[Depends(_auth)])
def risk_zone(zone_id: str, history: int = Query(12, ge=0, le=200)):
    r = _read("risk_latest.csv")
    row = r[r["zone_id"] == zone_id]
    if row.empty:
        raise HTTPException(status_code=404, detail=f"unknown zone {zone_id}")
    out = {"latest": _records(row)[0], "history": []}
    hp = _out_dir() / "risk_history.csv"
    if history and hp.exists():
        h = pd.read_csv(hp)
        h = h[h["zone_id"] == zone_id].sort_values("date").tail(history)
        out["history"] = _records(h[["date", "target_date", "risk_class", "hazard", "risk_score", "ndvi_q50"]])
    return out


@app.get("/forecast/{zone_id}", dependencies=[Depends(_auth)])
def forecast(zone_id: str):
    f = _read("forecast_latest.csv")
    row = f[f["zone_id"] == zone_id]
    if row.empty:
        raise HTTPException(status_code=404, detail=f"unknown zone {zone_id}")
    return _records(row)[0]


@app.get("/alerts", dependencies=[Depends(_auth)])
def alerts(lang: str = Query("en", pattern="^(en|sw)$"), whatsapp: bool = False):
    a = _read("alerts.csv")
    col = "whatsapp_en" if (whatsapp and lang == "en") else f"sms_{lang}"
    return _records(a[["zone_id", "risk_class", "hazard", "risk_score", col]].rename(columns={col: "message"}))


@app.get("/metrics", dependencies=[Depends(_auth)])
def metrics():
    out = {"forecast_metrics": _records(_read("metrics.csv"))}
    rp = _out_dir() / "class_reliability.csv"
    if rp.exists():
        out["class_reliability"] = _records(pd.read_csv(rp))
    vp = _out_dir() / "validation_summary.csv"
    if vp.exists():
        out["survey_validation"] = _records(pd.read_csv(vp))
    return out
