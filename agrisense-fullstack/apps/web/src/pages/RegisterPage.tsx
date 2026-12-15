import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Alert, Button, Input } from "@agrisense/ui-web";
import { emailVerificationSchema, PASSWORD_MIN, fieldErrors as toFieldErrors, registerSchema } from "@agrisense/shared";
import { useAuth } from "../auth/AuthContext";
import { AuthLayout } from "../components/AuthLayout";
import { useAuthForm } from "./forms";

export function RegisterPage() {
  const { register, verifyEmail, resendVerification } = useAuth();
  const navigate = useNavigate();
  const { formRef, fieldErrors, formError, busy, run } = useAuthForm();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [organisation, setOrganisation] = useState("");
  const [password, setPassword] = useState("");
  const [verificationCode, setVerificationCode] = useState("");
  const [verificationStep, setVerificationStep] = useState(false);
  const [notice, setNotice] = useState("");

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (verificationStep) {
      void run(
        () => {
          const r = emailVerificationSchema.safeParse({ email, code: verificationCode });
          return r.success ? null : toFieldErrors(r.error);
        },
        async () => {
          await verifyEmail({ email, code: verificationCode });
          navigate("/signin", { replace: true, state: { verifiedEmail: email } });
        },
      );
      return;
    }

    void run(
      () => {
        const r = registerSchema.safeParse({ fullName, email, organisation, password });
        return r.success ? null : toFieldErrors(r.error);
      },
      async () => {
        const result = await register({ fullName, email, organisation, password });
        setEmail(result.email);
        setVerificationStep(true);
      },
    );
  }

  async function sendAnotherCode() {
    setNotice("");
    await run(
      () => null,
      async () => {
        await resendVerification({ email });
        setNotice("If a signup is pending for this address, a new code is on its way.");
      },
    );
  }

  return (
    <AuthLayout>
      <section className="as-auth-card" aria-labelledby={verificationStep ? "verify-title" : "register-title"}>
        {verificationStep ? (
          <>
            <p className="as-auth-card__eyebrow">ONE LAST STEP</p>
            <h2 id="verify-title">Check your email</h2>
            <p className="as-auth-card__intro">Enter the 6-digit code we sent to <strong>{email}</strong>. It expires in 10 minutes.</p>
            {formError && <Alert>{formError}</Alert>}
            <form ref={formRef} onSubmit={onSubmit} noValidate>
              <Input
                label="Email verification code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={verificationCode}
                onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                error={fieldErrors.code}
                required
              />
              <Button type="submit" block loading={busy}>Verify email</Button>
            </form>
            {notice && <Alert tone="info">{notice}</Alert>}
            <div className="as-auth-card__verify-actions">
              <Button variant="secondary" onClick={() => void sendAnotherCode()} loading={busy}>Send a new code</Button>
              <Button variant="ghost" onClick={() => { setVerificationStep(false); setVerificationCode(""); }}>Back to sign up</Button>
            </div>
          </>
        ) : (
          <>
            <p className="as-auth-card__eyebrow">GET STARTED</p>
            <h2 id="register-title">Create your account</h2>
            <p className="as-auth-card__intro">A clearer view of your growing season starts here.</p>
            <form ref={formRef} onSubmit={onSubmit} noValidate>
              {formError && <Alert>{formError}</Alert>}
              <Input label="Full name" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} error={fieldErrors.fullName} required />
              <Input label="Email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} error={fieldErrors.email} required />
              <Input
                label="Organisation (optional)"
                autoComplete="organization"
                value={organisation}
                onChange={(e) => setOrganisation(e.target.value)}
                error={fieldErrors.organisation}
              />
              <Input
                label="Password"
                type="password"
                autoComplete="new-password"
                hint={`At least ${PASSWORD_MIN} characters, with a letter and a number`}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                error={fieldErrors.password}
                required
              />
              <Button type="submit" block loading={busy}>Create account</Button>
            </form>
            <p className="as-auth-card__switch">
              Already have an account? <Link to="/signin">Sign in</Link>
            </p>
          </>
        )}
      </section>
    </AuthLayout>
  );
}
