import { Text, View } from "react-native";
import { colors, formatDate, type HistoryPoint } from "@agrisense/shared";

/** Dependency-free bar chart of risk score over time. One accessible element with a spoken summary. */
export function TrendBars({ points, zoneId }: { points: HistoryPoint[]; zoneId: string }) {
  if (points.length < 2) return <Text style={{ color: colors.textMuted }}>Not enough history yet to draw a trend.</Text>;
  const recent = points.slice(-24);
  const first = recent[0]!;
  const last = recent[recent.length - 1]!;
  const peak = recent.reduce((a, b) => (b.riskScore > a.riskScore ? b : a));
  const summary = `Risk score for zone ${zoneId} went from ${first.riskScore.toFixed(2)} on ${formatDate(first.obsDate)} to ${last.riskScore.toFixed(2)} on ${formatDate(last.obsDate)}. Peak ${peak.riskScore.toFixed(2)}.`;

  return (
    <View>
      <View accessible accessibilityRole="image" accessibilityLabel={summary} style={{ height: 96, flexDirection: "row", alignItems: "flex-end", gap: 2, borderBottomWidth: 1, borderColor: colors.border }}>
        {recent.map((p) => (
          <View
            key={p.obsDate}
            style={{ flex: 1, height: Math.max(3, Math.round(Math.min(1, p.riskScore) * 96)), backgroundColor: colors.riskSolid[p.riskClass], borderTopLeftRadius: 2, borderTopRightRadius: 2 }}
          />
        ))}
      </View>
      <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 4 }}>
        {formatDate(first.obsDate)} to {formatDate(last.obsDate)} · peak {peak.riskScore.toFixed(2)}
      </Text>
    </View>
  );
}
