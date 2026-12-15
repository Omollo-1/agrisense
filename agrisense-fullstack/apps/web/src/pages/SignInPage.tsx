import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Alert, Button, Input } from "@agrisense/ui-web";
import { fieldErrors as toFieldErrors, loginSchema } from "@agrisense/shared";
import { useAuth } from "../auth/AuthContext";
import { AuthLayout } from "../components/AuthLayout";
import { useAuthForm } from "./forms";

export function SignInPage() {
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const locationState = location.state as { from?: string; verifiedEmail?: string } | null;
  const from = locationState?.from ?? "/dashboard";
  const { formRef, fieldErrors, formError, busy, run } = useAuthForm();
  const [email, setEmail] = useState(locationState?.verifiedEmail ?? "");
  const [password, setPassword] = useState("");

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void run(
      () => {
        const r = loginSchema.safeParse({ email, password });
        return r.success ? null : toFieldErrors(r.error);
      },
      async () => {
        await signIn({ email, password });
        navigate(from, { replace: true });
      },
    );
  }

  return (
    <AuthLayout>
      <section className="as-auth-card" aria-labelledby="signin-title">
        <p className="as-auth-card__eyebrow">YOUR FIELD DASHBOARD</p>
        <h2 id="signin-title">Sign in</h2>
        <p className="as-auth-card__intro">A quick look at crop health and flood risk, all in one place.</p>
        {locationState?.verifiedEmail && <Alert tone="info">Email verified. You can now sign in.</Alert>}
        <form ref={formRef} onSubmit={onSubmit} noValidate>
          {formError && <Alert>{formError}</Alert>}
          <Input label="Email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} error={fieldErrors.email} required />
          <Input label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={fieldErrors.password} required />
          <Button type="submit" block loading={busy}>
            Sign in
          </Button>
        </form>
        <p className="as-auth-card__switch">
          New to AgriSense? <Link to="/register">Create an account</Link>
        </p>
      </section>
    </AuthLayout>
  );
}
