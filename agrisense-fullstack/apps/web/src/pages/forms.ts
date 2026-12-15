import { useEffect, useRef, useState } from "react";
import { ApiError } from "@agrisense/shared";

/** Shared behaviour for the two auth forms: busy flag, field errors, form-level error, focus on first problem. */
export function useAuthForm() {
  const formRef = useRef<HTMLFormElement>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // After errors render, move focus to the first invalid field (or the summary) so keyboard and screen-reader users land on the problem.
  useEffect(() => {
    if (Object.keys(fieldErrors).length === 0 && !formError) return;
    const first = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    first?.focus();
  }, [fieldErrors, formError]);

  async function run(validate: () => Record<string, string> | null, action: () => Promise<void>) {
    setFormError(null);
    const problems = validate();
    if (problems) {
      setFieldErrors(problems);
      setFormError("Please fix the highlighted fields.");
      return;
    }
    setFieldErrors({});
    setBusy(true);
    try {
      await action();
    } catch (err) {
      if (err instanceof ApiError) {
        setFieldErrors(err.fields);
        setFormError(err.message);
      } else {
        setFormError("Something went wrong. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  return { formRef, fieldErrors, formError, busy, run };
}
