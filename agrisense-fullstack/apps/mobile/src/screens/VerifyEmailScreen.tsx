import { useState } from "react";
import { Text } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Alert, Button, Card, Input, Screen } from "@agrisense/ui-mobile";
import { colors, emailVerificationSchema, fieldErrors as toFieldErrors, fontSize, space } from "@agrisense/shared";
import { useAuth } from "../auth/AuthContext";
import type { RootStackParams } from "../navigation";
import { useAuthForm } from "./useAuthForm";

export function VerifyEmailScreen({ navigation, route }: NativeStackScreenProps<RootStackParams, "VerifyEmail">) {
  const { verifyEmail, resendVerification } = useAuth();
  const { fieldErrors, formError, busy, run } = useAuthForm();
  const [code, setCode] = useState("");
  const [notice, setNotice] = useState("");
  const { email } = route.params;

  const submit = () =>
    run(
      () => {
        const result = emailVerificationSchema.safeParse({ email, code });
        return result.success ? null : toFieldErrors(result.error);
      },
      async () => {
        await verifyEmail({ email, code });
        navigation.replace("SignIn", { verifiedEmail: email });
      },
    );

  const sendAnotherCode = () => {
    setNotice("");
    void run(
      () => null,
      async () => {
        await resendVerification({ email });
        setNotice("If a signup is pending for this address, a new code is on its way.");
      },
    );
  };

  return (
    <Screen>
      <Card title="Check your email">
        <Text style={{ color: colors.textMuted, fontSize: fontSize.md, marginBottom: space.lg }}>
          Enter the 6-digit code sent to {email}. It expires in 10 minutes.
        </Text>
        {formError ? <Alert>{formError}</Alert> : null}
        <Input
          label="Email verification code"
          value={code}
          onChangeText={(value) => setCode(value.replace(/\D/g, "").slice(0, 6))}
          error={fieldErrors.code}
          keyboardType="number-pad"
          maxLength={6}
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
        />
        <Button title="Verify email" onPress={submit} loading={busy} testID="verify-email-submit" />
      </Card>
      {notice ? <Alert tone="info">{notice}</Alert> : null}
      <Button title="Send a new code" variant="secondary" onPress={sendAnotherCode} loading={busy} />
    </Screen>
  );
}
