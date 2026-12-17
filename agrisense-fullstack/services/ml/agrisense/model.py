"""Forecast model: 30-day-ahead NDVI anomaly with calibrated uncertainty bands.

Design choices that make this defensible in front of an evaluator or an insurer:

* The target is the ANOMALY of the optical NDVI h dekads ahead, relative to that zone's own
  seasonal climatology. Seasonality is handed to the model for free, so skill is not inflated
  by simply knowing that the long rains green things up.
* Quantile regression (q10 / q50 / q90) gives an honest band, and its empirical coverage is
  reported on the untouched test period instead of being assumed.
* Quantile XGBoost and histogram gradient boosting are selected by expanding-window
  time-series CV and an embargo so a training target never overlaps validation. The test
  period is never used for selection or tuning.
* Every result is compared with three baselines: persistence, anomaly persistence, and
  climatology. A model that cannot beat climatology is not a product, and the report says so.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass, field

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.metrics import mean_absolute_error, mean_pinball_loss, mean_squared_error

from .features import FEATURE_COLS

log = logging.getLogger("agrisense.model")

try:
    from xgboost import XGBRegressor

    HAVE_XGB = True
except ImportError:  # pragma: no cover
    HAVE_XGB = False


def available_algorithms() -> tuple[str, ...]:
    return ("xgboost", "hist_gradient_boosting") if HAVE_XGB else ("hist_gradient_boosting",)


def _make_model(params: dict, alpha: float, seed: int, algorithm: str):
    if algorithm == "xgboost":
        if not HAVE_XGB:
            raise RuntimeError("XGBoost is unavailable; install the declared xgboost dependency.")
        return XGBRegressor(
            objective="reg:quantileerror",
            quantile_alpha=alpha,
            n_estimators=int(params["n_estimators"]),
            max_depth=int(params["max_depth"]),
            learning_rate=float(params["learning_rate"]),
            subsample=float(params["subsample"]),
            colsample_bytree=float(params["colsample_bytree"]),
            min_child_weight=float(params["min_child_weight"]),
            reg_lambda=float(params["reg_lambda"]),
            tree_method="hist",
            n_jobs=2,
            random_state=seed,
            verbosity=0,
        )
    if algorithm == "hist_gradient_boosting":
        return HistGradientBoostingRegressor(
            loss="quantile",
            quantile=alpha,
            max_iter=int(params["n_estimators"]),
            max_leaf_nodes=int(params["max_leaf_nodes"]),
            min_samples_leaf=int(params["min_samples_leaf"]),
            learning_rate=float(params["learning_rate"]),
            l2_regularization=float(params["reg_lambda"]),
            random_state=seed,
        )
    raise ValueError(f"Unknown model algorithm: {algorithm}")


@dataclass
class Bundle:
    models: dict
    feature_cols: list
    params: dict
    horizon: int
    trained_through: str
    quantiles: list
    algorithm: str = "xgboost"
    cv_scores: dict[str, float] = field(default_factory=dict)
    cv_pinball_loss: float | None = None
    conformal_adj: float = 0.0      # added to the upper band and subtracted from the lower band
    event_z: float = -1.0           # forecast-z threshold that flags a damaging dry-down (tuned on calibration data)

    def save(self, path):
        joblib.dump(self, path)

    @staticmethod
    def load(path) -> "Bundle":
        return joblib.load(path)


# --------------------------------------------------------------------------- data splits
def usable_rows(df: pd.DataFrame) -> pd.DataFrame:
    ok = df["y_anom"].notna() & df[FEATURE_COLS].replace([np.inf, -np.inf], np.nan).notna().all(axis=1)
    return df[ok]


def split_train_test(df: pd.DataFrame, cfg) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Train rows must have their TARGET before test_start (embargo). Test rows originate in the test period."""
    test_start = pd.Timestamp(cfg["model"]["test_start"])
    u = usable_rows(df)
    train = u[u["target_date"] < test_start]
    test = u[u["date"] >= test_start]
    return train, test


def _cv_folds(train: pd.DataFrame, n_folds: int):
    """Expanding window by target year: validate on each of the last n_folds years."""
    years = sorted(train["target_date"].dt.year.unique())
    val_years = years[-n_folds:]
    for y in val_years:
        start = pd.Timestamp(year=y, month=1, day=1)
        tr = train[train["target_date"] < start]
        va = train[train["target_date"].dt.year == y]
        if len(tr) > 200 and len(va) > 50:
            yield tr, va


# --------------------------------------------------------------------------- tuning
def _trial_params(trial, algorithm: str) -> dict:
    if algorithm == "xgboost":
        return {
            "n_estimators": trial.suggest_int("n_estimators", 80, 500, step=20),
            "max_depth": trial.suggest_int("max_depth", 2, 6),
            "learning_rate": trial.suggest_float("learning_rate", 0.02, 0.2, log=True),
            "subsample": trial.suggest_float("subsample", 0.6, 1.0),
            "colsample_bytree": trial.suggest_float("colsample_bytree", 0.5, 1.0),
            "min_child_weight": trial.suggest_float("min_child_weight", 1.0, 20.0, log=True),
            "reg_lambda": trial.suggest_float("reg_lambda", 0.1, 20.0, log=True),
        }
    return {
        "n_estimators": trial.suggest_int("n_estimators", 80, 500, step=20),
        "max_leaf_nodes": trial.suggest_int("max_leaf_nodes", 15, 63, step=8),
        "min_samples_leaf": trial.suggest_int("min_samples_leaf", 10, 40, step=5),
        "learning_rate": trial.suggest_float("learning_rate", 0.02, 0.2, log=True),
        "reg_lambda": trial.suggest_float("reg_lambda", 0.1, 20.0, log=True),
    }


def default_params(algorithm: str) -> dict:
    if algorithm == "hist_gradient_boosting":
        return {
            "n_estimators": 180,
            "max_leaf_nodes": 31,
            "min_samples_leaf": 20,
            "learning_rate": 0.08,
            "reg_lambda": 1.0,
        }
    if algorithm == "xgboost":
        return dict(n_estimators=240, max_depth=4, learning_rate=0.05, subsample=0.85, colsample_bytree=0.8, min_child_weight=3.0, reg_lambda=2.0)
    raise ValueError(f"Unknown model algorithm: {algorithm}")


def select_model(train: pd.DataFrame, cfg, tune_params: bool = True) -> tuple[str, dict, dict[str, float]]:
    """Select the quantile regressor with the lowest expanding-window CV pinball loss."""
    m = cfg["model"]
    seed = int(m["seed"])
    folds = list(_cv_folds(train, int(m["cv_folds"])))
    if not folds:
        algorithm = available_algorithms()[0]
        return algorithm, default_params(algorithm), {}

    import optuna

    optuna.logging.set_verbosity(optuna.logging.WARNING)
    scores: dict[str, float] = {}
    params_by_algorithm: dict[str, dict] = {}
    for algorithm in available_algorithms():
        if tune_params:
            def objective(trial):
                p = _trial_params(trial, algorithm)
                losses = []
                for tr, va in folds:
                    mdl = _make_model(p, 0.5, seed, algorithm).fit(tr[FEATURE_COLS], tr["y_anom"])
                    losses.append(mean_pinball_loss(va["y_anom"], mdl.predict(va[FEATURE_COLS]), alpha=0.5))
                return float(np.mean(losses))

            study = optuna.create_study(direction="minimize", sampler=optuna.samplers.TPESampler(seed=seed))
            study.optimize(objective, n_trials=int(m["optuna_trials"]), show_progress_bar=False)
            params_by_algorithm[algorithm] = dict(study.best_params)
            scores[algorithm] = float(study.best_value)
        else:
            params = default_params(algorithm)
            params_by_algorithm[algorithm] = params
            losses = []
            for tr, va in folds:
                mdl = _make_model(params, 0.5, seed, algorithm).fit(tr[FEATURE_COLS], tr["y_anom"])
                losses.append(mean_pinball_loss(va["y_anom"], mdl.predict(va[FEATURE_COLS]), alpha=0.5))
            scores[algorithm] = float(np.mean(losses))

    winner = min(scores, key=scores.get)
    log.info("selected %s by time-series CV pinball loss %.4f; candidates %s", winner, scores[winner], scores)
    return winner, params_by_algorithm[winner], scores


# --------------------------------------------------------------------------- fit / predict
def _fit_raw(train: pd.DataFrame, params: dict, cfg, algorithm: str) -> Bundle:
    qs = list(cfg["model"]["quantiles"])
    seed = int(cfg["model"]["seed"])
    models = {q: _make_model(params, q, seed, algorithm).fit(train[FEATURE_COLS], train["y_anom"]) for q in qs}
    return Bundle(models, list(FEATURE_COLS), params, int(cfg["model"]["horizon_dekads"]), str(train["target_date"].max().date()), qs, algorithm=algorithm)


def calibrate(train: pd.DataFrame, params: dict, cfg, algorithm: str) -> tuple[float, float]:
    """Split-conformal calibration (CQR) on the final training year, plus an event threshold.

    Quantile models are routinely over-confident out of sample. We fit on everything before the
    calibration year, measure how far the true value falls outside the q10-q90 band there, and
    widen the band by the 80th percentile of those misses. The event threshold is the forecast z
    that maximises F1 for "z <= -1 at the target dekad" on the same calibration year.
    """
    last = train["target_date"].max()
    cal_start = last - pd.Timedelta(days=int(cfg["model"].get("calibration_days", 730)))
    core = train[train["target_date"] < cal_start]
    cal = train[train["target_date"] >= cal_start]
    if len(core) < 300 or len(cal) < 80:
        return 0.0, -1.0
    b = _fit_raw(core, params, cfg, algorithm)
    q = predict_anom(b, cal)
    y = cal["y_anom"].to_numpy()
    scores = np.maximum(q[:, 0] - y, y - q[:, -1])            # CQR conformity score
    n = len(scores)
    level = min(1.0, np.ceil((n + 1) * 0.8) / n)
    adj = float(np.quantile(scores, level))

    std = cal["clim_std_tgt"].clip(lower=0.03).to_numpy()
    obs = (y / std) <= -1.0
    fz = q[:, len(b.quantiles) // 2] / std
    best, best_f1 = -1.0, -1.0
    for thr in np.arange(-1.2, -0.29, 0.1):  # bounded: a threshold near 0 would just flag every below-normal dekad
        pe = fz <= thr
        tp, fp, fn = (pe & obs).sum(), (pe & ~obs).sum(), (~pe & obs).sum()
        f1 = 2 * tp / (2 * tp + fp + fn) if (2 * tp + fp + fn) else 0.0
        if f1 > best_f1:
            best, best_f1 = float(thr), f1
    return adj, best


def fit(train: pd.DataFrame, params: dict, cfg, algorithm: str, cv_scores: dict[str, float]) -> Bundle:
    adj, ez = calibrate(train, params, cfg, algorithm)
    b = _fit_raw(train, params, cfg, algorithm)
    b.cv_scores = cv_scores
    b.cv_pinball_loss = cv_scores.get(algorithm)
    b.conformal_adj, b.event_z = adj, ez
    return b


def predict_anom(bundle: Bundle, df: pd.DataFrame) -> np.ndarray:
    X = df[bundle.feature_cols].replace([np.inf, -np.inf], np.nan).fillna(0.0)
    raw = np.column_stack([bundle.models[q].predict(X) for q in bundle.quantiles])
    raw.sort(axis=1)  # prevent quantile crossing
    return raw


def predict(bundle: Bundle, df: pd.DataFrame) -> pd.DataFrame:
    """Return NDVI forecasts (q10/q50/q90), forecast anomaly, z and VCI for each row of df."""
    raw = predict_anom(bundle, df)
    raw[:, 0] -= bundle.conformal_adj   # conformal widening of the band
    raw[:, -1] += bundle.conformal_adj
    out = df[["zone_id", "date", "target_date"]].copy().reset_index(drop=True)
    names = [f"q{int(round(q * 100)):02d}" for q in bundle.quantiles]
    clim = df["clim_mean_tgt"].to_numpy()
    for i, n in enumerate(names):
        out[f"ndvi_{n}"] = np.clip(clim + raw[:, i], 0.0, 1.0)
    mid = names[len(names) // 2]
    std = df["clim_std_tgt"].clip(lower=0.03).to_numpy()
    out["fc_anom"] = out[f"ndvi_{mid}"].to_numpy() - clim
    out["fc_z"] = out["fc_anom"] / std
    rng = df["clim_range_tgt"].to_numpy()
    cmin = df["clim_min_tgt"].to_numpy()
    out["fc_vci"] = np.clip((out[f"ndvi_{mid}"].to_numpy() - cmin) / rng, 0, 1)
    out["fc_vci_low"] = np.clip((out[f"ndvi_{names[0]}"].to_numpy() - cmin) / rng, 0, 1)
    return out


# --------------------------------------------------------------------------- evaluation
def _rmse(a, b):
    return float(np.sqrt(mean_squared_error(a, b)))


def evaluate(bundle: Bundle, test: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Compare against baselines on the held-out period. Returns (metrics, per-zone skill)."""
    pred = predict(bundle, test)
    y = test["y_ndvi"].to_numpy()
    q_lo, q_mid, q_hi = [pred[c].to_numpy() for c in ("ndvi_q10", "ndvi_q50", "ndvi_q90")]

    preds = {
        "model (q50)": q_mid,
        "persistence": test["ndvi_f"].to_numpy(),
        "anomaly persistence": test["anom"].to_numpy() + test["clim_mean_tgt"].to_numpy(),
        "climatology": test["clim_mean_tgt"].to_numpy(),
    }
    rows = []
    for name, p in preds.items():
        rows.append({"method": name, "rmse": _rmse(y, p), "mae": float(mean_absolute_error(y, p)), "bias": float(np.mean(p - y))})
    res = pd.DataFrame(rows)
    rmse = res.set_index("method")["rmse"]
    for base in ("persistence", "anomaly persistence", "climatology"):
        res[f"skill_vs_{base.replace(' ', '_')}"] = np.where(res["method"] == "model (q50)", 1 - rmse["model (q50)"] / rmse[base], np.nan)

    # Event detection: damaging negative anomaly (z <= -1 at the target dekad).
    std_t = test["clim_std_tgt"].clip(lower=0.03).to_numpy()
    obs_event = ((y - test["clim_mean_tgt"].to_numpy()) / std_t) <= -1.0
    ev = {}
    thr_by = {"model (q50)": bundle.event_z, "anomaly persistence": -1.0}
    for name in ("model (q50)", "anomaly persistence"):
        pe = ((preds[name] - test["clim_mean_tgt"].to_numpy()) / std_t) <= thr_by[name]
        tp, fp, fn = int((pe & obs_event).sum()), int((pe & ~obs_event).sum()), int((~pe & obs_event).sum())
        prec = tp / (tp + fp) if tp + fp else np.nan
        rec = tp / (tp + fn) if tp + fn else np.nan
        f1 = 2 * prec * rec / (prec + rec) if prec and rec and prec + rec else np.nan
        ev[name] = (prec, rec, f1)
    res["event_precision"] = res["method"].map(lambda m: ev.get(m, (np.nan,) * 3)[0])
    res["event_recall"] = res["method"].map(lambda m: ev.get(m, (np.nan,) * 3)[1])
    res["event_f1"] = res["method"].map(lambda m: ev.get(m, (np.nan,) * 3)[2])

    cover = float(np.mean((y >= q_lo) & (y <= q_hi)))
    res["interval_coverage_80"] = np.where(res["method"] == "model (q50)", cover, np.nan)
    res["interval_mean_width"] = np.where(res["method"] == "model (q50)", float(np.mean(q_hi - q_lo)), np.nan)
    res["n_test"] = len(test)
    res["observed_event_rate"] = float(obs_event.mean())

    # Per-zone skill versus climatology: is the model better everywhere or in a few zones only?
    tmp = pd.DataFrame({"zone_id": test["zone_id"].to_numpy(), "e_m": (y - q_mid) ** 2, "e_c": (y - preds["climatology"]) ** 2})
    zs = tmp.groupby("zone_id").mean()
    zs["skill_vs_climatology"] = 1 - np.sqrt(zs["e_m"]) / np.sqrt(zs["e_c"])
    return res, zs[["skill_vs_climatology"]].reset_index()


def train_and_evaluate(df: pd.DataFrame, cfg, tune_params: bool = True):
    train, test = split_train_test(df, cfg)
    if len(train) < 300:
        raise ValueError(f"Only {len(train)} usable training rows. Pull more history or move test_start later.")
    algorithm, params, cv_scores = select_model(train, cfg, tune_params)
    bundle = fit(train, params, cfg, algorithm, cv_scores)
    metrics, zone_skill = (evaluate(bundle, test) if len(test) else (pd.DataFrame(), pd.DataFrame()))
    return bundle, metrics, zone_skill, train, test
