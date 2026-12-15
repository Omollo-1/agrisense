import { useRef, useState } from "react";
import { Text } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Alert, Button, Card, Input, Screen, type InputHandle } from "@agrisense/ui-mobile";
import { colors, fieldErrors as toFieldErrors, fontSize, loginSchema, space } from "@agrisense/shared";
import { useAuth } from "../auth/AuthContext";
import type { RootStackParams } from "../navigation";
import { useAuthForm } from "./useAuthForm";

export function SignInScreen({ navigation, route }: NativeStackScreenProps<RootStackParams, "SignIn">) {
  const { signIn } = useAuth();
  const { fieldErrors, formError, busy, run } = useAuthForm();
  const [email, setEmail] = useState(route.params?.verifiedEmail ?? "");
  const [password, setPassword] = useState("");
  const passwordRef = useRef<InputHandle>(null);

  const submit = () =>
    run(
      () => {
        const r = loginSchema.safeParse({ email, password });
        return r.success ? null : toFieldErrors(r.error);
      },
      // On success the auth state flips and the navigator swaps to the dashboard by itself.
      () => signIn({ email, password }),
    );

  return (
    <Screen>
      <Text accessibilityRole="header" style={{ fontSize: fontSize.xxl, fontWeight: "700", color: colors.primary, marginBottom: space.md }}>
        AgriSense Kenya
      </Text>
      <Text style={{ color: colors.textMuted, fontSize: fontSize.md, marginBottom: space.lg }}>
        Crop health and flood risk, in one clear view.
      </Text>
      {route.params?.verifiedEmail ? <Alert tone="info">Email verified. You can now sign in.</Alert> : null}
      <Card title="Sign in">
        {formError ? <Alert>{formError}</Alert> : null}
        <Input
          label="Email"
          value={email}
          onChangeText={setEmail}
          error={fieldErrors.email}
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          textContentType="emailAddress"
          returnKeyType="next"
          onSubmitEditing={() => passwordRef.current?.focus()}
        />
        <Input
          ref={passwordRef}
          label="Password"
          value={password}
          onChangeText={setPassword}
          error={fieldErrors.password}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="current-password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
        />
        <Button title="Sign in" onPress={() => void submit()} loading={busy} testID="signin-submit" />
      </Card>
      <Button title="Create an account" variant="secondary" onPress={() => navigation.navigate("Register")} />
    </Screen>
  );
}
