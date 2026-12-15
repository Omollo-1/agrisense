"""Streamlit dashboard.  Run:  streamlit run app/dashboard.py

Reads the pipeline outputs folder (default ./outputs, or set AGRISENSE_OUTPUT_DIR).
"""
import json
import os
from pathlib import Path

import pandas as pd
import streamlit as st

OUT = Path(os.environ.get("AGRISENSE_OUTPUT_DIR", Path(__file__).resolve().parent.parent / "outputs"))
COLORS = {"Normal": "#2e7d32", "Watch": "#f9a825", "Alert": "#ef6c00", "Severe": "#c62828"}

st.set_page_config(page_title="AgriSense Kenya", layout="wide")
st.title("AgriSense Kenya")

if not (OUT / "run_summary.json").exists():
    st.error("No outputs found. Run `python run_pipeline.py` first.")
    st.stop()

summary = json.loads((OUT / "run_summary.json").read_text())
risk = pd.read_csv(OUT / "risk_latest.csv", parse_dates=["date", "target_date"])
zones = pd.read_csv(OUT / "zones.csv")
alerts = pd.read_csv(OUT / "alerts.csv") if (OUT / "alerts.csv").exists() else pd.DataFrame()

if str(summary.get("data_source", "")).startswith("SYNTHETIC"):
    st.warning("SYNTHETIC DEMO DATA: this only tests the software. It is not a real forecast.")

st.caption(f"{summary['pilot_area']}  |  latest dekad {summary['latest_dekad']}  |  forecast for {summary['forecast_target']}  |  data: {summary['data_source']}")

tab_map, tab_zone, tab_alerts, tab_evidence = st.tabs(["Risk map", "Zone detail", "Alerts", "Evidence"])

with tab_map:
    counts = risk["risk_class"].value_counts()
    cols = st.columns(4)
    for c, name in zip(cols, ["Normal", "Watch", "Alert", "Severe"]):
        c.metric(name, int(counts.get(name, 0)))
    m = risk.merge(zones[["zone_id", "lat", "lon"]], on="zone_id")
    m["color"] = m["risk_class"].map(COLORS)
    m["size"] = 450
    st.map(m, latitude="lat", longitude="lon", color="color", size="size")
    show = ["zone_id", "risk_class", "hazard", "risk_score", "ndvi_q10", "ndvi_q50", "ndvi_q90", "fc_z", "rain_ratio_30"]
    st.dataframe(risk.sort_values("risk_score", ascending=False)[show].round(2), use_container_width=True, hide_index=True)

with tab_zone:
    zid = st.selectbox("Zone", sorted(risk["zone_id"]))
    row = risk[risk["zone_id"] == zid].iloc[0]
    a, b, c = st.columns(3)
    a.metric("Risk", f"{row['risk_class']} ({row['hazard']})")
    b.metric("Forecast NDVI (30d)", f"{row['ndvi_q50']:.2f}", f"band {row['ndvi_q10']:.2f}-{row['ndvi_q90']:.2f}", delta_color="off")
    c.metric("Forecast vs normal", f"{row['fc_z']:.1f} std")
    pf = OUT / "panel_features.csv.gz"
    if pf.exists():
        p = pd.read_csv(pf, parse_dates=["date"])
        p = p[(p["zone_id"] == zid)].tail(72).set_index("date")
        st.subheader("Greenness vs normal (last ~2 years)")
        st.line_chart(p[["ndvi_f", "clim_mean"]].rename(columns={"ndvi_f": "NDVI (observed/filled)", "clim_mean": "Normal for this dekad"}))
        st.subheader("Radar backscatter VV (dB): sharp drops indicate standing water")
        st.line_chart(p[["vv_db"]])
        st.caption("Share of recent values from optical imagery: "
                   f"{(p['ndvi_src'] == 'optical').mean():.0%}. The rest is SAR-assisted or carried forward.")

with tab_alerts:
    if alerts.empty:
        st.success("No zones at or above the alert threshold.")
    else:
        lang = st.radio("Language", ["English", "Kiswahili"], horizontal=True)
        col = "sms_en" if lang == "English" else "sms_sw"
        st.dataframe(alerts[["zone_id", "risk_class", "hazard", col]], use_container_width=True, hide_index=True)
        st.download_button("Download alerts (CSV)", alerts.to_csv(index=False), "agrisense_alerts.csv", "text/csv")

with tab_evidence:
    st.write("This tab shows how much to trust the system. Numbers come from the untouched test period.")
    if (OUT / "metrics.csv").exists():
        st.subheader("Forecast accuracy vs simple baselines (RMSE, lower is better)")
        mt = pd.read_csv(OUT / "metrics.csv")
        st.dataframe(mt[["method", "rmse", "mae", "skill_vs_climatology", "interval_coverage_80", "event_f1"]].round(3), use_container_width=True, hide_index=True)
    if (OUT / "class_reliability.csv").exists():
        st.subheader("Do higher risk classes really precede more dry-downs?")
        cr = pd.read_csv(OUT / "class_reliability.csv")
        st.bar_chart(cr.set_index("risk_class")["observed_dry_down_rate"])
    if (OUT / "validation_summary.csv").exists():
        st.subheader("Validation against the farmer survey")
        st.dataframe(pd.read_csv(OUT / "validation_summary.csv"), use_container_width=True, hide_index=True)
    else:
        st.info("No farmer survey has been validated yet. Risk classes are rule-based hypotheses until then.")
