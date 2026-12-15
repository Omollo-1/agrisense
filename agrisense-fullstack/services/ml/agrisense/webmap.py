"""Standalone Leaflet web map (one HTML file, no server needed). Open it in any browser."""
from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

COLORS = {"Normal": "#2e7d32", "Watch": "#f9a825", "Alert": "#ef6c00", "Severe": "#c62828"}

TEMPLATE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AgriSense Kenya - risk map</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>
 html,body{height:100%;margin:0;font-family:system-ui,sans-serif}
 #map{height:100%}
 .panel{position:absolute;z-index:999;top:12px;right:12px;background:#fff;padding:10px 14px;border-radius:8px;box-shadow:0 1px 6px rgba(0,0,0,.3);max-width:300px;font-size:13px}
 .panel h3{margin:0 0 6px;font-size:15px}
 .sw{display:inline-block;width:12px;height:12px;border-radius:50%;margin-right:6px;vertical-align:middle}
 .warn{background:#fff3cd;color:#664d03;padding:4px 8px;border-radius:4px;margin-top:6px}
</style></head><body>
<div id="map"></div>
<div class="panel"><h3>__TITLE__</h3>
<div>Forecast for <b>__TARGET__</b></div>
__LEGEND__
__WARN__
<div style="margin-top:6px;color:#555">Click a cell for details.</div></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
const Z = __DATA__;
const map = L.map('map');
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap contributors'}).addTo(map);
const group = L.featureGroup();
Z.forEach(z => {
  const c = L.circle([z.lat, z.lon], {radius: __RADIUS__, color: z.color, fillColor: z.color, fillOpacity: 0.55, weight: 1});
  const el = document.createElement('div');
  const t = (s) => { const d = document.createElement('div'); d.textContent = s; el.appendChild(d); };
  const h = document.createElement('b'); h.textContent = z.zone_id + ': ' + z.risk_class; el.appendChild(h);
  t('Hazard: ' + z.hazard + '  (score ' + z.risk_score.toFixed(2) + ')');
  t('Forecast greenness (NDVI): ' + z.ndvi_q50.toFixed(2) + ' [' + z.ndvi_q10.toFixed(2) + ' - ' + z.ndvi_q90.toFixed(2) + ']');
  t('Forecast vs normal: ' + z.fc_z.toFixed(1) + ' std dev');
  t('30-day rain vs normal: ' + (z.rain_ratio_30 * 100).toFixed(0) + '%');
  c.bindPopup(el); group.addLayer(c);
});
group.addTo(map); map.fitBounds(group.getBounds().pad(0.2));
</script></body></html>"""


def build_webmap(risk: pd.DataFrame, zones: pd.DataFrame, out_path: Path, title: str, synthetic: bool = False, radius_m: float = 450) -> Path:
    m = risk.merge(zones[["zone_id", "lat", "lon"]], on="zone_id", how="left").dropna(subset=["lat", "lon"])
    recs = []
    for _, r in m.iterrows():
        recs.append(
            {
                "zone_id": str(r["zone_id"]), "lat": float(r["lat"]), "lon": float(r["lon"]),
                "risk_class": str(r["risk_class"]), "hazard": str(r["hazard"]), "risk_score": float(r["risk_score"]),
                "ndvi_q10": float(r["ndvi_q10"]), "ndvi_q50": float(r["ndvi_q50"]), "ndvi_q90": float(r["ndvi_q90"]),
                "fc_z": float(r["fc_z"]), "rain_ratio_30": float(r["rain_ratio_30"]), "color": COLORS[str(r["risk_class"])],
            }
        )
    target = pd.Timestamp(m["target_date"].max()).strftime("%d %b %Y") if len(m) else "n/a"
    legend = "".join(f'<div><span class="sw" style="background:{c}"></span>{k}</div>' for k, c in COLORS.items())
    warn = '<div class="warn">SYNTHETIC DEMO DATA. Not a real forecast.</div>' if synthetic else ""
    data = json.dumps(recs).replace("</", "<\\/")
    html = (TEMPLATE.replace("__DATA__", data).replace("__TITLE__", title).replace("__TARGET__", target)
            .replace("__LEGEND__", legend).replace("__WARN__", warn).replace("__RADIUS__", str(radius_m)))
    out_path = Path(out_path)
    out_path.write_text(html, encoding="utf-8")
    return out_path
