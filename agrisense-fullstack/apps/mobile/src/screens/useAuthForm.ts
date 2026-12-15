import { useState } from "react";
import { AccessibilityInfo } from "react-native";
import { ApiError } from "@agrisense/shared";

/** Busy flag, per-field errors and a form-level error, announced to screen readers (TalkBack / VoiceOver). */
export function useAuthForm() {
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fail = (message: string, fields: Record<string, string> = {}) => {
    setFieldErrors(fields);
    setFormError(message);
    AccessibilityInfo.announceForAccessibility(message);
  };

  async function run(validate: () => Record<string, string> | null, action: () => Promise<void>) {
    setFormError(null);
    const problems = validate();
    if (problems) {
      fail("Please fix the highlighted fields.", problems);
      return;
    }
    setFieldErrors({});
    setBusy(true);
    try {
      await action();
    } catch (err) {
      if (err instanceof ApiError) fail(err.message, err.fields);
      else fail("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return { fieldErrors, formError, busy, run };
}
