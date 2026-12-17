import { colors, formatDate, type HistoryPoint } from "@agrisense/shared";

const W = 520;
const H = 200;
const L = 40;
const R = 12;
const T = 12;
const B = 28;

/** Risk score over time (0 = no risk, 1 = extreme). Accessible: a text summary plus a data table behind a disclosure. */
export function TrendChart({ points, zoneId }: { points: HistoryPoint[]; zoneId: string }) {
  if (points.length < 2) return <p>Not enough history yet to draw a trend.</p>;

  const x = (i: number) => L + (i / (points.length - 1)) * (W - L - R);
  const y = (v: number) => T + (1 - Math.min(1, Math.max(0, v))) * (H - T - B);
  const path = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.riskScore).toFixed(1)}`).join(" ");
  const ndviPath = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.ndviQ50).toFixed(1)}`).join(" ");
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const peak = points.reduce((a, b) => (b.riskScore > a.riskScore ? b : a));
  const summary = `Risk score for zone ${zoneId} went from ${first.riskScore.toFixed(2)} on ${formatDate(first.obsDate)} to ${last.riskScore.toFixed(2)} on ${formatDate(last.obsDate)}. Peak ${peak.riskScore.toFixed(2)} on ${formatDate(peak.obsDate)}.`;
  const ndviSummary = `Median 30-day-ahead NDVI forecast for zone ${zoneId} went from ${first.ndviQ50.toFixed(2)} on ${formatDate(first.obsDate)} to ${last.ndviQ50.toFixed(2)} on ${formatDate(last.obsDate)}.`;

  return (
    <>
      <figure style={{ margin: 0 }}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} style={{ width: "100%", height: "auto" }}>
          {[0, 0.25, 0.5, 0.75, 1].map((g) => (
            <g key={g}>
              <line x1={L} x2={W - R} y1={y(g)} y2={y(g)} stroke={colors.border} strokeWidth={g === 0 ? 1.5 : 0.75} strokeDasharray={g === 0 ? undefined : "3 3"} />
              <text x={L - 6} y={y(g) + 4} textAnchor="end" fontSize="11" fill={colors.textMuted}>
                {g.toFixed(2)}
              </text>
            </g>
          ))}
          <path d={path} fill="none" stroke={colors.primary} strokeWidth={2.5} strokeLinejoin="round" />
          {points.map((p, i) => (
            <circle key={p.obsDate} cx={x(i)} cy={y(p.riskScore)} r={3.5} fill={colors.riskSolid[p.riskClass]} stroke="#fff" strokeWidth={1} />
          ))}
          <text x={L} y={H - 8} fontSize="11" fill={colors.textMuted}>
            {formatDate(first.obsDate)}
          </text>
          <text x={W - R} y={H - 8} textAnchor="end" fontSize="11" fill={colors.textMuted}>
            {formatDate(last.obsDate)}
          </text>
        </svg>
        <figcaption style={{ color: colors.textMuted, fontSize: "0.875rem" }}>{summary}</figcaption>
        <details>
          <summary>Show data table</summary>
          <table>
            <caption className="as-visually-hidden">Risk score and median 30-day NDVI forecast by date for zone {zoneId}</caption>
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Risk score</th>
                <th scope="col">Class</th>
                <th scope="col">Median forecast NDVI</th>
              </tr>
            </thead>
            <tbody>
              {points.slice(-12).map((p) => (
                <tr key={p.obsDate}>
                  <td>{formatDate(p.obsDate)}</td>
                  <td>{p.riskScore.toFixed(2)}</td>
                  <td>{p.riskClass}</td>
                  <td>{p.ndviQ50.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </figure>
      <figure style={{ margin: "1rem 0 0" }}>
        <h3>Forecast NDVI (30 days ahead)</h3>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ndviSummary} style={{ width: "100%", height: "auto" }}>
          {[0, 0.25, 0.5, 0.75, 1].map((g) => (
            <g key={g}>
              <line x1={L} x2={W - R} y1={y(g)} y2={y(g)} stroke={colors.border} strokeWidth={g === 0 ? 1.5 : 0.75} strokeDasharray={g === 0 ? undefined : "3 3"} />
              <text x={L - 6} y={y(g) + 4} textAnchor="end" fontSize="11" fill={colors.textMuted}>
                {g.toFixed(2)}
              </text>
            </g>
          ))}
          <path d={ndviPath} fill="none" stroke={colors.primary} strokeWidth={2.5} strokeLinejoin="round" />
          {points.map((p, i) => (
            <circle key={p.obsDate} cx={x(i)} cy={y(p.ndviQ50)} r={3.5} fill={colors.riskSolid.Normal} stroke="#fff" strokeWidth={1} />
          ))}
          <text x={L} y={H - 8} fontSize="11" fill={colors.textMuted}>
            {formatDate(first.obsDate)}
          </text>
          <text x={W - R} y={H - 8} textAnchor="end" fontSize="11" fill={colors.textMuted}>
            {formatDate(last.obsDate)}
          </text>
        </svg>
        <figcaption style={{ color: colors.textMuted, fontSize: "0.875rem" }}>{ndviSummary}</figcaption>
      </figure>
    </>
  );
}
