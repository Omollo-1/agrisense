"""Alert messages for SMS and WhatsApp, in English and Kiswahili.

Farmers and scheme managers in Kisumu County are reached far more reliably by SMS and
WhatsApp than by a dashboard, so the product's real output is a short, actionable message.
The Kiswahili text should be reviewed by a native speaker (ideally a local extension officer)
before any live use; Dholuo and other local languages are a natural next step.
"""
from __future__ import annotations

import pandas as pd

from .risk import CLASSES

CLASS_SW = {"Watch": "Angalizo", "Alert": "Tahadhari", "Severe": "Hatari kubwa"}
HAZARD_EN = {"drought": "dry-spell/crop stress", "flood": "flooding"}
HAZARD_SW = {"drought": "ukame", "flood": "mafuriko"}

ADVICE_EN = {
    ("drought", "Watch"): "Check soil moisture; plan irrigation.",
    ("drought", "Alert"): "Irrigate now; avoid new planting.",
    ("drought", "Severe"): "Prioritise water for young crops; call your extension officer.",
    ("flood", "Watch"): "Clear drainage channels.",
    ("flood", "Alert"): "Open drains; protect harvested produce.",
    ("flood", "Severe"): "Move produce to high ground; avoid low fields.",
}
ADVICE_SW = {
    ("drought", "Watch"): "Angalia unyevu wa udongo; panga umwagiliaji.",
    ("drought", "Alert"): "Mwagilia sasa; epuka kupanda mapya.",
    ("drought", "Severe"): "Weka maji kwa mazao machanga; wasiliana na afisa ugani.",
    ("flood", "Watch"): "Safisha mifereji ya maji.",
    ("flood", "Alert"): "Fungua mifereji; linda mazao yaliyovunwa.",
    ("flood", "Severe"): "Hamisha mazao kwenye sehemu za juu; epuka mashamba ya chini.",
}


def _fit(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def build_messages(risk: pd.DataFrame, cfg, zone_names: dict | None = None) -> pd.DataFrame:
    """One row per zone at or above alerts.min_class."""
    min_level = CLASSES.index(cfg["alerts"]["min_class"])
    limit = int(cfg["alerts"]["sms_max_chars"])
    rows = []
    for _, r in risk[risk["risk_level"] >= min_level].iterrows():
        hz, cl = r["hazard"], r["risk_class"]
        if hz == "none":
            hz = "drought"
        name = (zone_names or {}).get(r["zone_id"], r["zone_id"])
        when = pd.Timestamp(r["target_date"]).strftime("%d %b")
        en = f"AgriSense {name}: {cl} - {HAZARD_EN[hz]} risk to {when}. {ADVICE_EN[(hz, cl)]}"
        sw = f"AgriSense {name}: {CLASS_SW[cl]} ya {HAZARD_SW[hz]} hadi {when}. {ADVICE_SW[(hz, cl)]}"
        rows.append(
            {
                "zone_id": r["zone_id"],
                "risk_class": cl,
                "hazard": hz,
                "risk_score": r["risk_score"],
                "sms_en": _fit(en, limit),
                "sms_sw": _fit(sw, limit),
                "whatsapp_en": en + f" (forecast greenness {r['ndvi_q50']:.2f}, low-end {r['ndvi_q10']:.2f})",
            }
        )
    cols = ["zone_id", "risk_class", "hazard", "risk_score", "sms_en", "sms_sw", "whatsapp_en"]
    return pd.DataFrame(rows, columns=cols).sort_values("risk_score", ascending=False).reset_index(drop=True)
