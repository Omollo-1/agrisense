import { forwardRef, useState, type ComponentRef, type ReactNode } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { colors, fontSize, minTarget, radius, space, type RiskClass } from "@agrisense/shared";

/* ------------------------------------------------------------------ Button */
export interface ButtonProps {
  title: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "danger" | "ghost";
  loading?: boolean;
  disabled?: boolean;
  /** Overrides the spoken label when the visible title is not descriptive enough. */
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

export function Button({ title, onPress, variant = "primary", loading, disabled, accessibilityLabel, testID, style }: ButtonProps) {
  const inactive = disabled || loading;
  const v = buttonVariants[variant];
  return (
    <Pressable
      testID={testID}
      onPress={inactive ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      style={({ pressed }) => [styles.btn, { backgroundColor: pressed ? v.pressed : v.bg, borderColor: v.border, opacity: inactive ? 0.6 : 1 }, style]}
    >
      {loading && <ActivityIndicator color={v.fg} style={{ marginRight: space.sm }} />}
      <Text style={[styles.btnText, { color: v.fg }]}>{title}</Text>
    </Pressable>
  );
}

const buttonVariants = {
  primary: { bg: colors.primary, pressed: colors.primaryPressed, fg: colors.primaryText, border: colors.primary },
  secondary: { bg: colors.surface, pressed: "#EAF3ED", fg: colors.primary, border: colors.primary },
  danger: { bg: colors.danger, pressed: "#821F16", fg: "#FFFFFF", border: colors.danger },
  ghost: { bg: "transparent", pressed: "rgba(255,255,255,0.15)", fg: colors.primaryText, border: colors.primaryText },
} as const;

/* ------------------------------------------------------------------ Input */
export interface InputProps extends Omit<TextInputProps, "style"> {
  label: string;
  error?: string | undefined;
  hint?: string;
}

/** Handle for calling .focus() / .blur() on an Input (React Native 0.88 types the instance via ComponentRef). */
export type InputHandle = ComponentRef<typeof TextInput>;

export const Input = forwardRef<InputHandle, InputProps>(function Input({ label, error, hint, secureTextEntry, ...rest }, ref) {
  const [shown, setShown] = useState(false);
  const [focused, setFocused] = useState(false);
  const isPassword = !!secureTextEntry;

  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      <View style={styles.inputRow}>
        <TextInput
          ref={ref}
          {...rest}
          accessibilityLabel={label}
          accessibilityHint={hint}
          // Announces the error when the field is focused with a screen reader.
          accessibilityState={{ disabled: rest.editable === false }}
          secureTextEntry={isPassword && !shown}
          onFocus={(e) => {
            setFocused(true);
            rest.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            rest.onBlur?.(e);
          }}
          placeholderTextColor={colors.textMuted}
          style={[styles.input, focused && styles.inputFocused, !!error && styles.inputError]}
        />
        {isPassword && (
          <Pressable
            onPress={() => setShown((s) => !s)}
            accessibilityRole="button"
            accessibilityLabel={shown ? "Hide password" : "Show password"}
            style={styles.showBtn}
          >
            <Text style={styles.showBtnText}>{shown ? "Hide" : "Show"}</Text>
          </Pressable>
        )}
      </View>
      {error ? (
        <Text style={styles.error} accessibilityLiveRegion="polite" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </View>
  );
});

/* ------------------------------------------------------------------ Card */
export function Card({ title, children, style }: { title?: string; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.card, style]}>
      {title ? (
        <Text style={styles.cardTitle} accessibilityRole="header">
          {title}
        </Text>
      ) : null}
      {children}
    </View>
  );
}

/* ------------------------------------------------------------------ Alert */
export function Alert({ tone = "error", children }: { tone?: "error" | "info" | "warning"; children: ReactNode }) {
  const t = alertTones[tone];
  return (
    <View
      accessibilityRole={tone === "error" ? "alert" : undefined}
      accessibilityLiveRegion={tone === "error" ? "assertive" : "polite"}
      style={[styles.alert, { backgroundColor: t.bg, borderColor: t.fg }]}
    >
      <Text style={{ color: t.fg, fontSize: fontSize.md }}>{children}</Text>
    </View>
  );
}

const alertTones = {
  error: { bg: colors.dangerBg, fg: colors.danger },
  info: { bg: "#E8F0FE", fg: "#0B3B8F" },
  warning: { bg: "#FFF3CD", fg: "#5F4300" },
} as const;

/* ------------------------------------------------------------------ RiskBadge */
const GLYPH: Record<RiskClass, string> = { Normal: "●", Watch: "▲", Alert: "◆", Severe: "■" };

/** Colour + shape + text, so risk is never conveyed by colour alone. */
export function RiskBadge({ level }: { level: RiskClass }) {
  const c = colors.risk[level];
  return (
    <View style={[styles.badge, { backgroundColor: c.bg, borderColor: c.fg }]} accessible accessibilityLabel={`Risk level ${level}`}>
      <Text style={{ color: c.fg, fontWeight: "700", fontSize: fontSize.sm }}>
        {GLYPH[level]} {level}
      </Text>
    </View>
  );
}

/* ------------------------------------------------------------------ Screen */
export interface ScreenProps {
  children: ReactNode;
  /** Scroll the content (default). Set false for fixed layouts. */
  scroll?: boolean;
  /** Optional element pinned in a green header bar, e.g. the app name and a sign-out button. */
  header?: ReactNode;
  /** Pull-to-refresh (only when scrolling). */
  onRefresh?: () => void;
  refreshing?: boolean;
  testID?: string;
}

export function Screen({ children, scroll = true, header, onRefresh, refreshing = false, testID }: ScreenProps) {
  const body = scroll ? (
    <ScrollView
      contentContainerStyle={styles.screenBody}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} colors={[colors.primary]} /> : undefined}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={styles.screenBody}>{children}</View>
  );
  return (
    <SafeAreaView style={styles.screen} testID={testID} edges={["top", "left", "right", "bottom"]}>
      {header ? <View style={styles.header}>{header}</View> : null}
      {body}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  btn: {
    minHeight: minTarget,
    minWidth: minTarget,
    borderRadius: radius.md,
    borderWidth: 2,
    paddingHorizontal: space.xl,
    paddingVertical: space.sm,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  btnText: { fontSize: fontSize.md, fontWeight: "700" },
  field: { marginBottom: space.lg },
  label: { fontSize: fontSize.md, fontWeight: "700", color: colors.text, marginBottom: space.xs },
  hint: { fontSize: fontSize.sm, color: colors.textMuted, marginBottom: space.xs },
  inputRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  input: {
    flex: 1,
    minHeight: minTarget,
    borderWidth: 2,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    fontSize: fontSize.lg, // large text: easier to read and tap
    color: colors.text,
    backgroundColor: colors.surface,
  },
  inputFocused: { borderColor: colors.focus },
  inputError: { borderColor: colors.danger },
  showBtn: { minHeight: minTarget, minWidth: minTarget + 8, alignItems: "center", justifyContent: "center", paddingHorizontal: space.sm },
  showBtnText: { color: colors.primary, fontWeight: "700", fontSize: fontSize.md },
  error: { color: colors.danger, fontWeight: "700", fontSize: fontSize.sm + 1, marginTop: space.xs },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
    marginBottom: space.md,
  },
  cardTitle: { fontSize: fontSize.lg, fontWeight: "700", color: colors.text, marginBottom: space.sm },
  alert: { borderWidth: 1, borderRadius: radius.md, padding: space.md, marginBottom: space.md },
  badge: { alignSelf: "flex-start", borderWidth: 1, borderRadius: 999, paddingHorizontal: space.md, paddingVertical: 2 },
  screen: { flex: 1, backgroundColor: colors.bg },
  screenBody: { padding: space.lg, paddingBottom: space.xxl, ...(Platform.OS === "web" ? { maxWidth: 560, width: "100%", alignSelf: "center" as const } : null) },
  header: {
    backgroundColor: colors.primary,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
});
