# AgriSense Kenya v2

Field-level crop stress and flood early warning for the **West Kano Irrigation Scheme** (Kisumu County). Built from scratch as a modular, tested pipeline: Earth Engine data, a leak-free forecast model with honest uncertainty, transparent risk rules, SMS and WhatsApp alerts in English and Kiswahili, and a ground-truth survey kit that turns the demo into evidence.

## What is new compared with v1

| # | Improvement | Why it matters |
|---|---|---|
| 1 | **Sentinel-1 radar fused with Sentinel-2** | Kano is cloudy in the rains, exactly when crops are at risk. SAR fills the optical gaps and detects flooding, so the product covers drought **and** flood. |
| 2 | **Cropland-only signal** (ESA WorldCover mask) | Papyrus wetlands and trees no longer dilute the crop signal. |
| 3 | **Zones and a 10-day (dekadal) time step** | Standard in food-security monitoring, comparable to CHIRPS and FEWS NET products. |
| 4 | **Anomaly-based forecasting** (vs the zone's own seasonal normal) | Skill is not inflated by "the rains make things green". Compared with persistence and climatology baselines. |
| 5 | **Leak-free by construction, with tests that can fail** | Climatology and gap-fill models are fitted on training years only; features are strictly backward-looking; the tests were mutation-checked. |
| 6 | **Out-of-time evaluation with an embargo** | The test period (2025 onward) is never touched during tuning. |
| 7 | **Conformal calibration of the uncertainty band** | The reported 80% band is checked and corrected, not assumed. |
| 8 | **Risk classes validated out-of-sample** | The report shows how often each class (Normal to Severe) was actually followed by a dry-down. |
| 9 | **Ground-truth survey kit (KoboToolbox XLSForm) and validator** | Hit rate, false-alarm rate and basis risk against farmer-reported loss. This is what insurers and evaluators ask for. |
| 10 | **Alerts people can use** | 160-character SMS, English and Kiswahili, with a WhatsApp variant. |
| 11 | **API with optional API key, Streamlit dashboard, standalone web map** | One pipeline, three ways to consume it. |
| 12 | **Data-protection-first survey design** | No names, consent first, opt-in phone numbers, aligned with Kenya's Data Protection Act, 2019 (have it reviewed). |

## Quick start (Colab or local)

```bash
pip install -r requirements.txt
python run_pipeline.py --mode synthetic --trials 5     # offline test of the whole pipeline
python -m pytest tests -q                              # 15 tests
```

Real data:

```bash
# 1. put your scheme boundary (or plot polygons) in Earth Engine as an asset, then set in config.yaml:
#      aoi.asset_id: "projects/<project>/assets/west_kano_boundary"
#      gee.project:  "<your-gcp-project-id>"
# 2. authenticate once
earthengine authenticate
# 3. smoke-test one year, then run everything
python -m agrisense.gee_data --check
python run_pipeline.py --mode gee
# with survey data
python run_pipeline.py --mode gee --use-cache --survey data/survey_export.csv
```

Serve the results:

```bash
streamlit run app/dashboard.py
uvicorn agrisense.api:app --port 8000        # set AGRISENSE_API_KEY to require X-API-Key
open outputs/webmap.html                      # standalone Leaflet map
```

## Layout

```
config.yaml                 every threshold and path
run_pipeline.py             end-to-end run, writes outputs/ and REPORT.md
agrisense/gee_data.py       Sentinel-2 (Cloud Score+), Sentinel-1, CHIRPS, ERA5-Land, WorldCover
agrisense/features.py       causal features, SAR gap fill, climatology (train years only)
agrisense/model.py          quantile XGBoost + Optuna + conformal band + baselines
agrisense/risk.py           drought and flood scores, classes, season indices, class reliability
agrisense/alerts.py         SMS and WhatsApp text (en, sw)
agrisense/validate_survey.py  survey vs satellite index, trigger and basis-risk table
agrisense/api.py            FastAPI service
agrisense/webmap.py         standalone web map
app/dashboard.py            Streamlit dashboard
survey/                     KoboToolbox form (build_xlsform.py -> .xlsx)
tests/                      15 tests incl. leakage checks
```

## How risk is computed (deliberately simple and explainable)

* **Drought score** = 0.5 x forecast vegetation condition (VCI) shortfall + 0.3 x forecast z-score shortfall + 0.2 x 30-day rainfall deficit.
* **Flood score** from the radar: VV backscatter at open-water levels (below -15 dB) plus a sharp drop (more than 3 dB) versus the zone's own recent median, weighted by 30-day rainfall excess.
* Classes: Normal below 0.25, Watch 0.25 to 0.50, Alert 0.50 to 0.75, Severe above 0.75. All weights and edges live in `config.yaml` and are meant to be **calibrated against the survey**.

## What has and has not been verified

**Verified here (synthetic data):** the whole pipeline runs; 15 tests pass; leakage tests fail when a leak is deliberately introduced; the model beats persistence and climatology on the held-out period; risk classes rise monotonically in observed dry-down rate; the API and dashboard start and respond.

**Not verified, and you must do before quoting any number:**

1. `gee_data.py` has **not been run against live Earth Engine** (no authenticated session was available). It compiles and uses only API calls that exist in the current client, but expect to fix small issues on the first run. Use `--check` first.
2. **Synthetic results are not evidence.** Skill, coverage and survey AUCs from `--mode synthetic` only prove the software works. Real skill is whatever the real run reports, which may be lower.
3. The bbox in `config.yaml` is an **approximate placeholder**. Use the real scheme boundary. (Your earlier shapefile, `kimathi_Boundary.shp`, is the campus boundary and is not the Kano area.)
4. Risk thresholds are hypotheses until validated against farmer-reported outcomes.
5. Targets are optical-only, so forecast skill cannot be measured during persistently cloudy dekads.
6. The Kiswahili alert text needs review by a native speaker or extension officer.

## Suggested path to a fundable product

1. **Week 1:** run on real data; fix GEE issues; get the first honest `REPORT.md`.
2. **Weeks 1-3:** deploy the Kobo form with scheme staff; target 150+ plots across two seasons so validation is not just indicative.
3. **Then:** tune thresholds on survey results; pilot weekly SMS alerts with one cooperative; record whether farmers act on them (that is your impact and jobs evidence).
4. **Insurers:** use `validation_trigger_table.csv` as the basis-risk exhibit.
