import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, Card, Layout, RiskBadge, Spinner } from "@agrisense/ui-web";
import { ApiError, RISK_CLASSES, formatDate, formatNumber, formatPercent, type AlertMessage, type DashboardSummary, type HistoryPoint, type ZoneRisk } from "@agrisense/shared";
import { useAuth } from "../auth/AuthContext";
import { TrendChart } from "../components/TrendChart";
import { ZoneMap } from "../components/ZoneMap";

interface Data {
  summary: DashboardSummary;
  zones: ZoneRisk[];
  alerts: AlertMessage[];
}

export function DashboardPage() {
  const { user, signOut, services } = useAuth();
  const { api } = services;
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryPoint[] | null>(null);
  const [lang, setLang] = useState<"en" | "sw">("en");
  const [signingOut, setSigningOut] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [summary, zones, alerts] = await Promise.all([api.summary(), api.zones(), api.alerts()]);
      setData({ summary, zones, alerts });
      setSelected((cur) => cur ?? zones[0]?.zoneId ?? null);
    } catch (err) {
      // A 401 already signed the user out (see AuthProvider); anything else is shown with a retry.
      if (!(err instanceof ApiError && err.status === 401)) setError(err instanceof ApiError ? err.message : "Could not load the dashboard.");
    }
  }, [api]);

  useEffect(() => {
    void load();
    headingRef.current?.focus(); // after navigation, put screen-reader focus on the page heading
  }, [load]);

  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    setHistory(null);
    api
      .zoneHistory(selected, 60)
      .then((h) => !cancelled && setHistory(h))
      .catch(() => !cancelled && setHistory([]));
    return () => {
      cancelled = true;
    };
  }, [api, selected]);

  const zone = data?.zones.find((z) => z.zoneId === selected) ?? null;
  const run = data?.summary.run ?? null;

  return (
    <Layout
      actions={
        <Button
          variant="ghost"
          loading={signingOut}
          onClick={async () => {
            setSigningOut(true);
            await signOut();
          }}
        >
          Sign out
        </Button>
      }
      footer={<>AgriSense Kenya · Risk scores are decision support, not a guarantee. Forecasts look about 30 days ahead.</>}
    >
      <h1 ref={headingRef} tabIndex={-1} style={{ marginTop: 0 }}>
        Dashboard
      </h1>

      <Card title="Your account" headingLevel={2} aria-label="Your account">
        <dl style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "0.25rem 1rem", margin: 0 }}>
          <dt>Name</dt>
          <dd style={{ margin: 0 }}>{user?.fullName}</dd>
          <dt>Email</dt>
          <dd style={{ margin: 0 }}>{user?.email}</dd>
          {user?.organisation && (
            <>
              <dt>Organisation</dt>
              <dd style={{ margin: 0 }}>{user.organisation}</dd>
            </>
          )}
          <dt>Role</dt>
          <dd style={{ margin: 0 }}>{user?.role}</dd>
          <dt>Last sign-in</dt>
          <dd style={{ margin: 0 }}>{user?.lastLoginAt ? formatDate(user.lastLoginAt) : "This is your first visit"}</dd>
        </dl>
      </Card>

      <div style={{ height: "1rem" }} />

      {error && (
        <>
          <Alert>{error}</Alert>
          <Button onClick={() => void load()}>Try again</Button>
        </>
      )}
      {!data && !error && (
        <p>
          <Spinner label="Loading the dashboard" /> Loading the dashboard…
        </p>
      )}

      {data && (
        <>
          {run?.isSynthetic && (
            <Alert tone="warning">
              <strong>Demo data.</strong> These numbers were generated to test the software. They are not a real forecast for any farm.
            </Alert>
          )}
          {run && (
            <p style={{ color: "#4a5a50" }}>
              {run.pilotArea} · observed to {formatDate(run.latestDekad)} · forecast for {formatDate(run.forecastTarget)} · data source: {run.dataSource}
            </p>
          )}

          {run && (
            <Card title="Model evaluation" headingLevel={2}>
              <dl style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "0.25rem 1rem", margin: 0 }}>
                <dt>Selected algorithm</dt>
                <dd style={{ margin: 0 }}>{run.modelAlgorithm === "unknown" ? "Not recorded" : run.modelAlgorithm.replace(/_/g, " ")}</dd>
                <dt>Training rows</dt>
                <dd style={{ margin: 0 }}>{run.trainingRows?.toLocaleString() ?? "Not recorded"}</dd>
                <dt>Held-out test rows</dt>
                <dd style={{ margin: 0 }}>{run.testRows?.toLocaleString() ?? "Not recorded"}</dd>
                <dt>Held-out RMSE</dt>
                <dd style={{ margin: 0 }}>{run.testRmse === null ? "Not recorded" : formatNumber(run.testRmse, 3)}</dd>
                <dt>CV pinball loss</dt>
                <dd style={{ margin: 0 }}>{run.cvPinballLoss === null ? "Not recorded" : formatNumber(run.cvPinballLoss, 3)}</dd>
                <dt>Skill vs climatology</dt>
                <dd style={{ margin: 0 }}>{run.skillVsClimatology === null ? "Not recorded" : formatPercent(run.skillVsClimatology)}</dd>
                <dt>80% interval coverage</dt>
                <dd style={{ margin: 0 }}>{run.intervalCoverage80 === null ? "Not recorded" : formatPercent(run.intervalCoverage80)}</dd>
              </dl>
              <p>Model selection uses expanding-window time-series cross-validation. Held-out metrics are reported separately and are not used to select the model.</p>
            </Card>
          )}

          <section aria-labelledby="counts-h">
            <h2 id="counts-h">Zones by risk</h2>
            <ul style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(9rem, 1fr))", gap: "0.75rem", listStyle: "none", padding: 0 }}>
              {RISK_CLASSES.map((c) => (
                <li key={c} className="as-card">
                  <RiskBadge level={c} />
                  <div style={{ fontSize: "2rem", fontWeight: 700 }} aria-label={`${data.summary.riskCounts[c]} zones at ${c}`}>
                    {data.summary.riskCounts[c]}
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(20rem, 1fr))", gap: "1rem" }}>
            <Card title="Map" headingLevel={2}>
              <ZoneMap zones={data.zones} selectedId={selected} onSelect={setSelected} />
            </Card>

            <Card title={zone ? `Zone ${zone.zoneId}` : "Zone details"} headingLevel={2}>
              {zone ? (
                <>
                  <p>
                    <RiskBadge level={zone.riskClass} /> {zone.hazard !== "none" && <span>· {zone.hazard} risk</span>}
                  </p>
                  <dl style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "0.25rem 1rem" }}>
                    <dt>Risk score</dt>
                    <dd style={{ margin: 0 }}>{formatNumber(zone.riskScore)} (0 to 1)</dd>
                    <dt>Forecast greenness</dt>
                    <dd style={{ margin: 0 }}>
                      {formatNumber(zone.ndviQ50)} (likely range {formatNumber(zone.ndviQ10)} to {formatNumber(zone.ndviQ90)})
                    </dd>
                    <dt>Versus normal</dt>
                    <dd style={{ margin: 0 }}>{formatNumber(zone.fcZ, 1)} standard deviations</dd>
                    <dt>30-day rain</dt>
                    <dd style={{ margin: 0 }}>{formatPercent(zone.rainRatio30)} of normal</dd>
                    <dt>Cropland share</dt>
                    <dd style={{ margin: 0 }}>{formatPercent(zone.croplandFrac)}</dd>
                  </dl>
                  {history ? <TrendChart points={history} zoneId={zone.zoneId} /> : <Spinner label="Loading history" />}
                </>
              ) : (
                <p>Select a zone on the map or in the table.</p>
              )}
            </Card>
          </div>

          <div style={{ height: "1rem" }} />

          <Card title="All zones" headingLevel={2}>
            {/* Scrollable region must be focusable so keyboard users can scroll it. */}
            <div style={{ overflowX: "auto" }} tabIndex={0} role="region" aria-label="Zones table, scrollable">
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <caption className="as-visually-hidden">All monitoring zones, highest risk first</caption>
                <thead>
                  <tr>
                    {["Zone", "Risk", "Hazard", "Score", "Forecast NDVI", "Rain vs normal"].map((h) => (
                      <th key={h} scope="col" style={{ textAlign: "left", padding: "0.5rem", borderBottom: "2px solid #b9c4bc" }}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.zones.map((z) => (
                    <tr key={z.zoneId} aria-selected={z.zoneId === selected} style={z.zoneId === selected ? { background: "#eaf3ed" } : undefined}>
                      <th scope="row" style={{ textAlign: "left", padding: "0.5rem" }}>
                        <Button variant="secondary" onClick={() => setSelected(z.zoneId)} aria-label={`Select zone ${z.zoneId}`}>
                          {z.zoneId}
                        </Button>
                      </th>
                      <td style={{ padding: "0.5rem" }}>
                        <RiskBadge level={z.riskClass} />
                      </td>
                      <td style={{ padding: "0.5rem" }}>{z.hazard}</td>
                      <td style={{ padding: "0.5rem" }}>{formatNumber(z.riskScore)}</td>
                      <td style={{ padding: "0.5rem" }}>{formatNumber(z.ndviQ50)}</td>
                      <td style={{ padding: "0.5rem" }}>{formatPercent(z.rainRatio30)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <div style={{ height: "1rem" }} />

          <Card title={`Alerts (${data.alerts.length})`} headingLevel={2}>
            <fieldset style={{ border: 0, padding: 0, margin: "0 0 0.75rem" }}>
              <legend className="as-label">Message language</legend>
              {(
                [
                  ["en", "English"],
                  ["sw", "Kiswahili"],
                ] as const
              ).map(([code, name]) => (
                <label key={code} style={{ marginRight: "1.25rem", display: "inline-flex", alignItems: "center", gap: "0.4rem", minHeight: "2.75rem" }}>
                  <input type="radio" name="lang" checked={lang === code} onChange={() => setLang(code)} style={{ width: "1.25rem", height: "1.25rem" }} />
                  {name}
                </label>
              ))}
            </fieldset>
            {data.alerts.length === 0 ? (
              <p>No zones need an alert right now.</p>
            ) : (
              <ul style={{ paddingLeft: "1.25rem" }}>
                {data.alerts.map((a) => (
                  <li key={a.zoneId} style={{ marginBottom: "0.5rem" }} lang={lang === "sw" ? "sw" : "en"}>
                    {lang === "en" ? a.smsEn : a.smsSw}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </Layout>
  );
}
