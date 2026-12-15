import { useState } from "react";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Alert, Button, Card, Input, Screen } from "@agrisense/ui-mobile";
import { PASSWORD_MIN, fieldErrors as toFieldErrors, registerSchema, space } from "@agrisense/shared";
import { View } from "react-native";
import { useAuth } from "../auth/AuthContext";
import type { RootStackParams } from "../navigation";
import { useAuthForm } from "./useAuthForm";

export function RegisterScreen({ navigation }: NativeStackScreenProps<RootStackParams, "Register">) {
  const { register } = useAuth();
  const { fieldErrors, formError, busy, run } = useAuthForm();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [organisation, setOrganisation] = useState("");
  const [password, setPassword] = useState("");

  const submit = () =>
    run(
      () => {
        const r = registerSchema.safeParse({ fullName, email, organisation, password });
        return r.success ? null : toFieldErrors(r.error);
      },
      async () => {
        const result = await register({ fullName, email, organisation, password });
        navigation.navigate("VerifyEmail", { email: result.email });
      },
    );

  return (
    <Screen>
      <Card title="Create your account">
        {formError ? <Alert>{formError}</Alert> : null}
        <Input label="Full name" value={fullName} onChangeText={setFullName} error={fieldErrors.fullName} autoComplete="name" textContentType="name" />
        <Input
          label="Email"
          value={email}
          onChangeText={setEmail}
          error={fieldErrors.email}
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          textContentType="emailAddress"
        />
        <Input
          label="Organisation (optional)"
          hint="For example your cooperative, scheme or company"
          value={organisation}
          onChangeText={setOrganisation}
          error={fieldErrors.organisation}
          autoComplete="organization"
        />
        <Input
          label="Password"
          hint={`At least ${PASSWORD_MIN} characters, with a letter and a number`}
          value={password}
          onChangeText={setPassword}
          error={fieldErrors.password}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="new-password"
          textContentType="newPassword"
        />
        <Button title="Create account" onPress={() => void submit()} loading={busy} testID="register-submit" />
      </Card>
      <View style={{ height: space.sm }} />
      <Button title="I already have an account" variant="secondary" onPress={() => navigation.navigate("SignIn")} />
    </Screen>
  );
}
