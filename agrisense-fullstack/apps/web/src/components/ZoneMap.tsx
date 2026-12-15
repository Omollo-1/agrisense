import { colors, type ZoneRisk } from "@agrisense/shared";

const W = 480;
const H = 320;
const PAD = 36;

/**
 * Offline schematic map: zone centroids scaled to an SVG (no tile server, so it works on poor connections).
 * Every zone is a keyboard-focusable button; colour is backed up by the label in the legend and the zone's aria-label.
 */
export function ZoneMap({ zones, selectedId, onSelect }: { zones: ZoneRisk[]; selectedId: string | null; onSelect(id: string): void }) {
  if (zones.length === 0) return <p>No zones to show yet.</p>;

  const lons = zones.map((z) => z.lon);
  const lats = zones.map((z) => z.lat);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  // Same scale on both axes so the layout is not distorted.
  const span = Math.max(maxLon - minLon, maxLat - minLat, 0.0001);
  const scale = Math.min(W - 2 * PAD, H - 2 * PAD) / span;
  const offX = (W - (maxLon - minLon) * scale) / 2;
  const offY = (H - (maxLat - minLat) * scale) / 2;
  const px = (lon: number) => offX + (lon - minLon) * scale;
  const py = (lat: number) => H - (offY + (lat - minLat) * scale); // north is up

  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Map of monitoring zones. Each circle is a zone; press Enter to select." style={{ width: "100%", height: "auto", background: "#eef3ee", borderRadius: 10 }}>
      <text x={W - 12} y={20} textAnchor="end" fontSize="12" fill={colors.textMuted}>
        N ↑
      </text>
      {zones.map((z) => {
        const selected = z.zoneId === selectedId;
        const cx = px(z.lon);
        const cy = py(z.lat);
        const label = `Zone ${z.zoneId}: ${z.riskClass}${z.hazard !== "none" ? `, ${z.hazard}` : ""}, risk score ${z.riskScore.toFixed(2)}`;
        return (
          <g
            key={z.zoneId}
            role="button"
            tabIndex={0}
            aria-label={label}
            aria-pressed={selected}
            style={{ cursor: "pointer", outline: "none" }}
            onClick={() => onSelect(z.zoneId)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelect(z.zoneId);
              }
            }}
            className="zone-node"
          >
            <circle cx={cx} cy={cy} r={selected ? 20 : 16} fill={colors.riskSolid[z.riskClass]} stroke={selected ? colors.text : "#fff"} strokeWidth={selected ? 4 : 2} />
            <text x={cx} y={cy + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill="#fff" stroke="#000" strokeWidth="0.4" paintOrder="stroke" pointerEvents="none">
              {z.zoneId.replace(/^Z0*/, "") || "0"}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
