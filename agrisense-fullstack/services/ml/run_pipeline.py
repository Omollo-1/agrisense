"""AgriSense Kenya v2: end-to-end pipeline.

    python run_pipeline.py --mode synthetic          # offline test, no Earth Engine needed
    python run_pipeline.py --mode gee                # real pull from Earth Engine (authenticate first)
    python run_pipeline.py --mode gee --use-cache    # reuse data/panel_raw.csv from an earlier pull
    python run_pipeline.py --mode gee --survey data/survey_export.csv

Outputs are written to outputs/ (CSV, model, web map, auto-generated evidence report).
"""
from __future__ import annotations

import argparse
import json
import logging
import warnings
from datetime import datetime
from pathlib import Path

import pandas as pd

from agrisense import alerts as alerts_mod
from agrisense import model as M
from agrisense import risk as R
from agrisense import validate_survey as V
from agrisense.config import data_dir, load_config, output_dir
from agrisense.features import build_features
from agrisense.webmap import build_webmap

log = logging.getLogger("agrisense")


def load_data(cfg, mode: str, use_cache: bool, n_zones: int):
    dd = data_dir(cfg)
    survey = None
    if mode == "synthetic":
        from agrisense.synthetic import make_synthetic

        panel, zones, survey = make_synthetic(n_zones=n_zones)
        return panel, zones, survey
    raw, zfile = dd / "panel_raw.csv", dd / "zones.csv"
    if use_cache and raw.exists() and zfile.exists():
        return pd.read_csv(raw, parse_dates=["date"]), pd.read_csv(zfile), None
    from agrisense.gee_data import fetch_panel

    panel, zones = fetch_panel(cfg, cache_dir=dd / "gee_cache")
    panel.to_csv(raw, index=False)
    zones.to_csv(zfile, index=False)
    return panel, zones, None


def run(cfg, mode="synthetic", use_cache=False, tune=True, survey_path=None, n_zones=12) -> dict:
    out = output_dir(cfg)
    panel, zones, survey = load_data(cfg, mode, use_cache, n_zones)
    if survey_path:
        survey = pd.read_csv(survey_path)
        survey = V.assign_zones(survey, zones) if "zone_id" not in survey.columns else survey
    synthetic = mode == "synthetic"

    log.info("building features for %d zones, %d rows", panel["zone_id"].nunique(), len(panel))
    feat = build_features(panel, cfg)

    log.info("training and evaluating")
    bundle, metrics, zone_skill, train, test = M.train_and_evaluate(feat, cfg, tune_params=tune)
    model_metrics = metrics[metrics["method"] == "model (q50)"] if len(metrics) else pd.DataFrame()

    latest_mask = feat.groupby("zone_id")["date"].transform("max") == feat["date"]
    fc_latest = M.predict(bundle, feat[latest_mask])
    risk_latest = R.latest_risk(feat, fc_latest, cfg)

    risk_hist = pd.DataFrame()
    if len(test):
        risk_hist = R.score_risk(test, M.predict(bundle, test), cfg)

    reliability = R.class_reliability(risk_hist, feat)
    sidx = R.season_index(feat, cfg)
    msgs = alerts_mod.build_messages(risk_latest, cfg)

    validation = None
    if survey is not None and len(survey):
        try:
            summary, trig, zs = V.validate(survey, sidx, cfg)
            validation = summary
            pd.DataFrame([summary]).T.rename(columns={0: "value"}).to_csv(out / "validation_summary.csv")
            trig.to_csv(out / "validation_trigger_table.csv", index=False)
            zs.to_csv(out / "validation_zone_seasons.csv", index=False)
        except ValueError as exc:
            log.warning("survey validation skipped: %s", exc)

    # ---- write outputs
    zones.to_csv(out / "zones.csv", index=False)
    fc_latest.to_csv(out / "forecast_latest.csv", index=False)
    risk_latest.to_csv(out / "risk_latest.csv", index=False)
    if len(risk_hist):
        risk_hist.to_csv(out / "risk_history.csv", index=False)
    sidx.to_csv(out / "season_index.csv", index=False)
    if len(reliability):
        reliability.to_csv(out / "class_reliability.csv", index=False)
    metrics.to_csv(out / "metrics.csv", index=False)
    zone_skill.to_csv(out / "zone_skill.csv", index=False)
    msgs.to_csv(out / "alerts.csv", index=False)
    keep = ["zone_id", "date", "ndvi", "ndvi_f", "ndvi_src", "clim_mean", "clim_min", "clim_max", "anom", "z", "vci", "vv_db", "vh_db", "rain_30d", "rain_ratio_30"]
    feat[keep].to_csv(out / "panel_features.csv.gz", index=False)
    bundle.save(out / "model.joblib")
    build_webmap(risk_latest, zones, out / "webmap.html", "AgriSense Kenya v2", synthetic=synthetic)

    summary = {
        "data_source": "SYNTHETIC (pipeline test only)" if synthetic else "Google Earth Engine",
        "run_at": datetime.now().isoformat(timespec="seconds"),
        "pilot_area": "Synthetic demo area (illustrative coordinates)" if synthetic else cfg["project"]["pilot_area"],
        "n_zones": int(panel["zone_id"].nunique()),
        "panel_start": str(panel["date"].min().date()),
        "panel_end": str(panel["date"].max().date()),
        "latest_dekad": str(risk_latest["date"].max().date()) if len(risk_latest) else None,
        "forecast_target": str(pd.Timestamp(risk_latest["target_date"].max()).date()) if len(risk_latest) else None,
        "train_rows": int(len(train)),
        "test_rows": int(len(test)),
        "model_algorithm": bundle.algorithm,
        "cv_pinball_loss": bundle.cv_pinball_loss,
        "cv_scores": bundle.cv_scores,
        "test_rmse": float(model_metrics.iloc[0]["rmse"]) if len(model_metrics) else None,
        "best_params": bundle.params,
        "conformal_adj": bundle.conformal_adj,
        "event_z": bundle.event_z,
        "n_alerts": int(len(msgs)),
        "risk_counts": risk_latest["risk_class"].value_counts().to_dict(),
        "validation": validation,
    }
    (out / "run_summary.json").write_text(json.dumps(summary, indent=2, default=str))
    write_report(out, summary, metrics, zone_skill, validation, cfg, reliability)
    return summary


def write_report(out: Path, s: dict, metrics: pd.DataFrame, zone_skill: pd.DataFrame, validation, cfg, reliability=None):
    """Auto-generated, deliberately blunt evidence report. Paste its numbers into proposals only if they are real."""
    L = [f"# AgriSense Kenya v2: run report", ""]
    if s["data_source"].startswith("SYNTHETIC"):
        L += ["> **SYNTHETIC DATA.** This run only proves the pipeline works end to end. None of the numbers below are evidence of real-world skill.", ""]
    L += [f"- Data source: {s['data_source']}", f"- Pilot area: {s['pilot_area']}", f"- Zones: {s['n_zones']}",
          f"- Panel: {s['panel_start']} to {s['panel_end']}", f"- Latest dekad: {s['latest_dekad']}  (forecast for {s['forecast_target']})",
          f"- Selected model: {s['model_algorithm']} (time-series CV median pinball loss {s['cv_pinball_loss']:.4f})" if s["cv_pinball_loss"] is not None else f"- Selected model: {s['model_algorithm']}",
          f"- Train rows: {s['train_rows']}, out-of-time test rows: {s['test_rows']} (test starts {cfg['model']['test_start']})", ""]
    if s.get("cv_scores"):
        L += ["CV median pinball loss by candidate:", ""]
        for name, score in sorted(s["cv_scores"].items(), key=lambda item: item[1]):
            L.append(f"- {name}: {score:.4f}")
        L.append("")
    if len(metrics):
        m = metrics.set_index("method")
        mm = m.loc["model (q50)"]
        L += ["## Forecast skill on the untouched test period (30 days ahead)", "",
              "| Method | RMSE | MAE |", "|---|---|---|"]
        for name, r in m.iterrows():
            L.append(f"| {name} | {r['rmse']:.3f} | {r['mae']:.3f} |")
        L += ["",
              f"- Skill vs climatology: **{mm['skill_vs_climatology']:.1%}**; vs persistence: {mm['skill_vs_persistence']:.1%}; vs anomaly persistence: {mm['skill_vs_anomaly_persistence']:.1%}",
              f"- 80% interval empirical coverage: **{mm['interval_coverage_80']:.1%}** (target 80%; mean width {mm['interval_mean_width']:.2f} NDVI)",
              f"- Dry-down event detection (z <= -1): precision {mm['event_precision']:.2f}, recall {mm['event_recall']:.2f}, F1 {mm['event_f1']:.2f} "
              f"(anomaly-persistence baseline F1 {m.loc['anomaly persistence', 'event_f1']:.2f}; observed event rate {mm['observed_event_rate']:.0%})"]
        if len(zone_skill):
            share = float((zone_skill["skill_vs_climatology"] > 0).mean())
            L.append(f"- Model beats climatology in **{share:.0%}** of zones (median zone skill {zone_skill['skill_vs_climatology'].median():.1%})")
        L.append("")
    if reliability is not None and len(reliability):
        L += ["## Do the risk classes mean anything? (out-of-sample)", "",
              "Share of forecasts in each class that were followed by an observed dry-down (z <= -1) 30 days later:", "",
              "| Class | Forecasts | Observed dry-down rate | Mean observed z |", "|---|---|---|---|"]
        for _, r in reliability.iterrows():
            L.append(f"| {r['risk_class']} | {int(r['n'])} | {r['observed_dry_down_rate']:.0%} | {r['mean_observed_z']:.2f} |")
        L += ["", f"Base rate across all forecasts: {float(reliability['base_rate'].iloc[0]):.0%}. "
              "A useful system shows the rate rising from Normal to Severe.", ""]
    if validation:
        v = validation
        L += ["## Validation against the ground-truth survey", "",
              f"- Plots matched: {v['n_plots']}; zone-seasons: {v['n_zone_seasons']} ({v['reliability']})",
              f"- Damaging-season rate (loss >= {cfg['seasons']['loss_threshold_pct']}%): {v['damaging_rate']:.0%}",
              f"- Spearman (index vs loss), zone-season level: {v['spearman_zone_season']:.2f}",
              f"- AUC for damaging seasons: mean-z index {v['auc_drought_index']:.2f}, min-VCI {v['auc_min_vci']:.2f}, share of dry dekads {v['auc_frac_dry_dekads']:.2f}",
              f"- Flood detection AUC (plot level): {v['auc_flood_detection_plot_level']:.2f}"]
        if "best_trigger_mean_z" in v:
            L.append(f"- Best trigger: mean z <= {v['best_trigger_mean_z']:.1f} gives hit rate {v['best_trigger_hit_rate']:.0%} at false-alarm rate {v['best_trigger_false_alarm_rate']:.0%}")
        L.append("")
    else:
        L += ["## Ground-truth validation", "", "No survey supplied. Until real survey data is validated against the season index, the risk classes are rule-based hypotheses, not verified measurements.", ""]
    L += ["## Current risk", "", f"Counts by class: {s['risk_counts']}", ""]
    (out / "REPORT.md").write_text("\n".join(L), encoding="utf-8")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config", default=None)
    ap.add_argument("--mode", choices=["synthetic", "gee"], default="synthetic")
    ap.add_argument("--use-cache", action="store_true")
    ap.add_argument("--no-tune", action="store_true", help="skip Optuna, use defaults (fast)")
    ap.add_argument("--survey", default=None, help="CSV export of the ground-truth survey")
    ap.add_argument("--zones", type=int, default=12, help="synthetic mode only")
    ap.add_argument("--trials", type=int, default=None)
    args = ap.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    warnings.filterwarnings("ignore")
    over = {"model": {"optuna_trials": args.trials}} if args.trials else None
    cfg = load_config(args.config, over)
    s = run(cfg, args.mode, args.use_cache, not args.no_tune, args.survey, args.zones)
    print(json.dumps(s, indent=2, default=str))


if __name__ == "__main__":
    main()
