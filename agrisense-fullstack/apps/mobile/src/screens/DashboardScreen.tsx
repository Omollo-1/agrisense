import { useCallback, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Alert, Button, Card, RiskBadge, Screen } from "@agrisense/ui-mobile";
import {
  ApiError,
  RISK_CLASSES,
  colors,
  fontSize,
  formatDate,
  formatNumber,
  formatPercent,
  space,
  type AlertMessage,
  type DashboardSummary,
  type HistoryPoint,
  type ZoneRisk,
} from "@agrisense/shared";
import { useAuth } from "../auth/AuthContext";
import { TrendBars } from "../components/TrendBars";

interface Data {
  summary: DashboardSummary;
  zones: ZoneRisk[];
  alerts: AlertMessage[];
}

export function DashboardScreen() {
  const { user, signOut, services } = useAuth();
  const { api } = services;
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryPoint[] | null>(null);
  const [lang, setLang] = useState<"en" | "sw">("en");
  const [signingOut, setSigningOut] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [summary, zones, alerts] = await Promise.all([api.summary(), api.zones(), api.alerts()]);
      setData({ summary, zones, alerts });
      setSelected((cur) => cur ?? zones[0]?.zoneId ?? null);
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) setError(err instanceof ApiError ? err.message : "Could not load the dashboard.");
    }
  }, [api]);

  useEffect(() => {
    void load();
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
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        await load();
        setRefreshing(false);
      }}
      header={
        <>
          <Text accessibilityRole="header" style={{ color: colors.primaryText, fontSize: fontSize.lg, fontWeight: "700" }}>
            AgriSense Kenya
          </Text>
          <Button
            title="Sign out"
            variant="ghost"
            loading={signingOut}
            testID="signout"
            onPress={async () => {
              setSigningOut(true);
              await signOut();
            }}
          />
        </>
      }
    >
      <Card title="Your account">
        <Row k="Name" v={user?.fullName} />
        <Row k="Email" v={user?.email} />
        {user?.organisation ? <Row k="Organisation" v={user.organisation} /> : null}
        <Row k="Role" v={user?.role} />
        <Row k="Last sign-in" v={user?.lastLoginAt ? formatDate(user.lastLoginAt) : "This is your first visit"} />
      </Card>

      {error ? (
        <>
          <Alert>{error}</Alert>
          <Button title="Try again" onPress={() => void load()} />
        </>
      ) : null}
      {!data && !error ? <Text style={{ color: colors.textMuted }}>Loading the dashboard…</Text> : null}

      {data ? (
        <>
          {run?.isSynthetic ? (
            <Alert tone="warning">Demo data. These numbers were generated to test the software. They are not a real forecast for any farm.</Alert>
          ) : null}
          {run ? (
            <Text style={{ color: colors.textMuted, marginBottom: space.md }}>
              {run.pilotArea} · forecast for {formatDate(run.forecastTarget)}
            </Text>
          ) : null}

          <Card title="Zones by risk">
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.md }}>
              {RISK_CLASSES.map((c) => (
                <View key={c} style={{ width: "46%" }} accessible accessibilityLabel={`${data.summary.riskCounts[c]} zones at ${c}`}>
                  <RiskBadge level={c} />
                  <Text style={{ fontSize: fontSize.xxl, fontWeight: "700", color: colors.text }}>{data.summary.riskCounts[c]}</Text>
                </View>
              ))}
            </View>
          </Card>

          <Card title="Zones">
            <Text style={{ color: colors.textMuted, marginBottom: space.sm }}>Tap a zone for details. Highest risk first.</Text>
            {data.zones.map((z) => {
              const isSel = z.zoneId === selected;
              return (
                <Pressable
                  key={z.zoneId}
                  onPress={() => setSelected(z.zoneId)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSel }}
                  accessibilityLabel={`Zone ${z.zoneId}, ${z.riskClass}${z.hazard !== "none" ? `, ${z.hazard}` : ""}, risk score ${z.riskScore.toFixed(2)}`}
                  style={{
                    minHeight: 52,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingVertical: space.sm,
                    paddingHorizontal: space.sm,
                    borderRadius: 8,
                    backgroundColor: isSel ? "#EAF3ED" : "transparent",
                    borderBottomWidth: 1,
                    borderColor: colors.border,
                  }}
                >
                  <Text style={{ fontSize: fontSize.md, fontWeight: "700", color: colors.text }}>{z.zoneId}</Text>
                  <RiskBadge level={z.riskClass} />
                  <Text style={{ fontSize: fontSize.md, color: colors.text, width: 52, textAlign: "right" }}>{formatNumber(z.riskScore)}</Text>
                </Pressable>
              );
            })}
          </Card>

          {zone ? (
            <Card title={`Zone ${zone.zoneId}`}>
              <View style={{ marginBottom: space.sm }}>
                <RiskBadge level={zone.riskClass} />
              </View>
              <Row k="Hazard" v={zone.hazard === "none" ? "none" : zone.hazard} />
              <Row k="Forecast greenness" v={`${formatNumber(zone.ndviQ50)} (${formatNumber(zone.ndviQ10)} to ${formatNumber(zone.ndviQ90)})`} />
              <Row k="Versus normal" v={`${formatNumber(zone.fcZ, 1)} std dev`} />
              <Row k="30-day rain" v={`${formatPercent(zone.rainRatio30)} of normal`} />
              <Row k="Cropland share" v={formatPercent(zone.croplandFrac)} />
              <View style={{ height: space.md }} />
              {history ? <TrendBars points={history} zoneId={zone.zoneId} /> : <Text style={{ color: colors.textMuted }}>Loading history…</Text>}
            </Card>
          ) : null}

          <Card title={`Alerts (${data.alerts.length})`}>
            <View style={{ flexDirection: "row", gap: space.sm, marginBottom: space.md }}>
              <Button title="English" variant={lang === "en" ? "primary" : "secondary"} onPress={() => setLang("en")} />
              <Button title="Kiswahili" variant={lang === "sw" ? "primary" : "secondary"} onPress={() => setLang("sw")} />
            </View>
            {data.alerts.length === 0 ? (
              <Text style={{ color: colors.text }}>No zones need an alert right now.</Text>
            ) : (
              data.alerts.map((a) => (
                <Text key={a.zoneId} style={{ fontSize: fontSize.md, color: colors.text, marginBottom: space.sm }}>
                  • {lang === "en" ? a.smsEn : a.smsSw}
                </Text>
              ))
            )}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}

function Row({ k, v }: { k: string; v: string | undefined }) {
  return (
    <View style={{ flexDirection: "row", marginBottom: 4 }} accessible accessibilityLabel={`${k}: ${v ?? ""}`}>
      <Text style={{ width: 132, color: colors.textMuted, fontSize: fontSize.md }}>{k}</Text>
      <Text style={{ flex: 1, color: colors.text, fontSize: fontSize.md }}>{v}</Text>
    </View>
  );
}
