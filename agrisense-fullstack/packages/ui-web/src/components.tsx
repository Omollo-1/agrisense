import { forwardRef, useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";
import type { RiskClass } from "@agrisense/shared";

const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");

/* ------------------------------------------------------------------ Spinner */
export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <span role="status" aria-live="polite">
      <span className="as-spinner" aria-hidden="true" />
      <span className="as-visually-hidden">{label}</span>
    </span>
  );
}

/* ------------------------------------------------------------------ Button */
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "danger" | "ghost";
  block?: boolean;
  /** Shows a spinner, disables the button and announces the busy state. */
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", block, loading, disabled, children, className, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx("as-btn", `as-btn--${variant}`, block && "as-btn--block", className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading && <Spinner label="Please wait" />}
      <span>{children}</span>
    </button>
  );
});

/* ------------------------------------------------------------------ Input */
export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  label: string;
  error?: string | undefined;
  hint?: string;
  id?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ label, error, hint, id, type = "text", className, ...rest }, ref) {
  const auto = useId();
  const inputId = id ?? auto;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errId = error ? `${inputId}-error` : undefined;
  const [shown, setShown] = useState(false);
  const isPassword = type === "password";

  return (
    <div className="as-field">
      <label className="as-label" htmlFor={inputId}>
        {label}
      </label>
      {hint && (
        <p className="as-hint" id={hintId}>
          {hint}
        </p>
      )}
      <div className="as-input-wrap">
        <input
          ref={ref}
          id={inputId}
          type={isPassword && shown ? "text" : type}
          className={cx("as-input", className)}
          aria-invalid={error ? true : undefined}
          aria-describedby={[hintId, errId].filter(Boolean).join(" ") || undefined}
          {...rest}
        />
        {isPassword && (
          <button type="button" className="as-btn as-btn--secondary" onClick={() => setShown((s) => !s)} aria-pressed={shown}>
            {shown ? "Hide" : "Show"}
            <span className="as-visually-hidden"> password</span>
          </button>
        )}
      </div>
      {error && (
        <p className="as-error" id={errId}>
          {error}
        </p>
      )}
    </div>
  );
});

/* ------------------------------------------------------------------ Card */
export function Card({ title, headingLevel = 2, children, className, ...rest }: { title?: string; headingLevel?: 2 | 3 | 4; children: ReactNode; className?: string } & Omit<React.HTMLAttributes<HTMLElement>, "title">) {
  const H = `h${headingLevel}` as "h2" | "h3" | "h4";
  const headingId = useId();
  return (
    <section className={cx("as-card", className)} aria-labelledby={title ? headingId : undefined} {...rest}>
      {title && (
        <H className="as-card__title" id={headingId}>
          {title}
        </H>
      )}
      {children}
    </section>
  );
}

/* ------------------------------------------------------------------ Alert */
export function Alert({ tone = "error", children }: { tone?: "error" | "info" | "warning"; children: ReactNode }) {
  // Errors interrupt screen readers (role=alert); info/warning are polite.
  return (
    <div className={`as-alert as-alert--${tone}`} role={tone === "error" ? "alert" : "status"}>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ RiskBadge */
const GLYPH: Record<RiskClass, string> = { Normal: "●", Watch: "▲", Alert: "◆", Severe: "■" };

/** Colour + shape + text, so risk is never conveyed by colour alone. */
export function RiskBadge({ level }: { level: RiskClass }) {
  return (
    <span className={`as-badge as-badge--${level}`}>
      <span aria-hidden="true">{GLYPH[level]}</span>
      {level}
    </span>
  );
}

/* ------------------------------------------------------------------ Layout */
export function Layout({
  brand = "AgriSense Kenya",
  actions,
  narrow,
  footer,
  children,
}: {
  brand?: string;
  /** Right side of the header: user menu, sign-out button, etc. */
  actions?: ReactNode;
  narrow?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <a className="as-skip" href="#main">
        Skip to main content
      </a>
      <header className="as-header">
        <div className="as-header__inner">
          <p className="as-brand">{brand}</p>
          {actions && <nav aria-label="Account">{actions}</nav>}
        </div>
      </header>
      <main id="main" tabIndex={-1} className={cx("as-main", narrow && "as-main--narrow")}>
        {children}
      </main>
      {footer && <footer className="as-footer">{footer}</footer>}
    </>
  );
}
