"""Build the KoboToolbox / ODK XLSForm for AgriSense ground-truth collection.

Run:  python survey/build_xlsform.py     ->  survey/agrisense_ground_truth.xlsx
Upload the .xlsx to KoboToolbox (kf.kobotoolbox.org) as a new project, deploy, and share
the link with enumerators. Works offline on Android with KoboCollect.

Design principles
* Minimal personal data. No farmer names; plots are identified by a code. A phone number is
  collected only if the farmer opts in to alerts.
* Informed consent comes first, with a plain-language statement aligned to Kenya's Data
  Protection Act, 2019. Have your institution or the scheme review the wording.
* Every record carries a GPS point so it can be matched to a zone, plus a field photo for QA.
* Loss is computed from reported yield vs a normal-year yield, so enumerators do not guess percentages.
"""
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Font

OUT = Path(__file__).resolve().parent / "agrisense_ground_truth.xlsx"

SURVEY_COLS = ["type", "name", "label", "hint", "required", "relevant", "constraint", "constraint_message", "calculation", "appearance"]
survey = [
    ("start", "start", "", "", "", "", "", "", "", ""),
    ("end", "end", "", "", "", "", "", "", "", ""),
    ("today", "today", "", "", "", "", "", "", "", ""),
    ("note", "intro", "AgriSense Kenya crop outcome survey. We use satellite data to warn farmers about drought and floods. "
     "Your answers help us check whether the warnings match what really happens in the field. "
     "We will NOT record your name. Your plot is identified by a code only. Taking part is voluntary and you may stop at any time.", "", "", "", "", "", "", ""),
    ("select_one yes_no", "consent", "Do you agree to take part in this survey?", "", "yes", "", "", "", "", "horizontal"),
    ("text", "enumerator_id", "Enumerator code", "", "yes", "${consent}='yes'", "", "", "", ""),
    ("text", "plot_id", "Plot code (from the plot sticker or register)", "Example: KANO-0123", "yes", "${consent}='yes'", "", "", "", ""),
    ("geopoint", "plot_location", "Stand at the centre of the plot and capture GPS", "Wait for accuracy under 10 m if possible", "yes", "${consent}='yes'", "", "", "", ""),
    ("text", "season", "Season", "Format: year-LR (long rains) or year-SR (short rains), e.g. 2026-LR", "yes", "${consent}='yes'",
     "regex(., '^[0-9]{4}-(LR|SR)$')", "Use the format 2026-LR or 2026-SR", "", ""),
    ("select_one crop", "crop", "Main crop this season", "", "yes", "${consent}='yes'", "", "", "", ""),
    ("text", "crop_other", "Specify other crop", "", "yes", "${crop}='other'", "", "", "", ""),
    ("decimal", "area_acres", "Plot area (acres)", "", "yes", "${consent}='yes'", ". > 0 and . < 500", "Enter an area between 0 and 500 acres", "", ""),
    ("select_one water", "water_source", "Main water source", "", "yes", "${consent}='yes'", "", "", "", ""),
    ("date", "planting_date", "Planting date (approximate is fine)", "", "yes", "${consent}='yes'", ". <= today()", "Planting date cannot be in the future", "", ""),
    ("date", "harvest_date", "Harvest date (leave blank if not yet harvested)", "", "no", "${consent}='yes'", "", "", "", ""),
    ("decimal", "yield_kg", "Total harvest this season (kg)", "Leave blank if not yet harvested", "no", "${consent}='yes' and ${harvest_date} != ''", ". >= 0", "", "", ""),
    ("decimal", "normal_yield_kg", "Harvest in a NORMAL year on this plot (kg)", "Ask: in a good ordinary season, how much do you get?", "no", "${consent}='yes' and ${harvest_date} != ''", ". > 0", "Must be above zero", "", ""),
    ("calculate", "loss_pct", "", "", "", "${consent}='yes' and ${harvest_date} != ''", "",  "",
     "if(${normal_yield_kg} > 0, min(100, max(0, round((1 - ${yield_kg} div ${normal_yield_kg}) * 100, 0))), '')", ""),
    ("select_multiple cause", "cause", "What reduced the harvest? (select all that apply)", "", "no", "${consent}='yes' and ${harvest_date} != '' and ${loss_pct} > 10", "", "", "", ""),
    ("integer", "flood_days", "Roughly how many days was the plot under standing water this season?", "", "no", "${consent}='yes'", ". >= 0 and . <= 120", "", "", ""),
    ("integer", "dry_weeks", "Roughly how many weeks did crops show water stress this season?", "", "no", "${consent}='yes'", ". >= 0 and . <= 40", "", "", ""),
    ("image", "plot_photo", "Photo of the crop (optional, for quality checks)", "Do not photograph people", "no", "${consent}='yes'", "", "", "", ""),
    ("select_one yes_no", "alerts_opt_in", "Would you like to receive free SMS/WhatsApp weather and crop-stress alerts?", "", "no", "${consent}='yes'", "", "", "", "horizontal"),
    ("text", "phone", "Phone number for alerts", "Only used to send alerts. You can opt out at any time.", "yes", "${alerts_opt_in}='yes'",
     "regex(., '^(\\+254|0)[17][0-9]{8}$')", "Enter a Kenyan mobile number, e.g. 0712345678", "", ""),
]

choices_cols = ["list_name", "name", "label"]
choices = [
    ("yes_no", "yes", "Yes"), ("yes_no", "no", "No"),
    ("crop", "rice", "Rice"), ("crop", "maize", "Maize"), ("crop", "sugarcane", "Sugarcane"), ("crop", "sorghum", "Sorghum"),
    ("crop", "beans", "Beans"), ("crop", "vegetables", "Vegetables"), ("crop", "cotton", "Cotton"), ("crop", "other", "Other"),
    ("water", "irrigation_scheme", "Irrigation scheme canal"), ("water", "pump", "Pump from river/lake"),
    ("water", "rain", "Rain only"), ("water", "mixed", "Rain plus supplementary irrigation"),
    ("cause", "drought", "Drought / too little water"), ("cause", "flood", "Flood / waterlogging"),
    ("cause", "pests", "Pests"), ("cause", "disease", "Disease"), ("cause", "inputs", "Lack of seed, fertiliser or labour"),
    ("cause", "other", "Other"),
]

settings_cols = ["form_title", "form_id", "version", "default_language"]
settings = [("AgriSense Kenya - crop outcome survey", "agrisense_ground_truth_v1", "2026112501", "English (en)")]


def _sheet(wb, title, cols, rows):
    ws = wb.create_sheet(title)
    ws.append(cols)
    for c in ws[1]:
        c.font = Font(bold=True)
    for r in rows:
        ws.append(list(r))
    return ws


def main():
    wb = Workbook()
    wb.remove(wb.active)
    _sheet(wb, "survey", SURVEY_COLS, survey)
    _sheet(wb, "choices", choices_cols, choices)
    _sheet(wb, "settings", settings_cols, settings)
    wb.save(OUT)
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
