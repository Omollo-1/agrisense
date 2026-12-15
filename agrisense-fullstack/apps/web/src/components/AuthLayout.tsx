import type { ReactNode } from "react";

function BrandMark() {
  return (
    <svg className="as-brand-mark" viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="19" fill="currentColor" />
      <circle cx="46" cy="17" r="5" fill="#f3c76a" />
      <path d="M9 47c10-4 19-4 29-1 7 2 12 4 17 7M9 53c10-3 19-3 28 0" fill="none" stroke="#d5e5ad" strokeLinecap="round" strokeWidth="2.4" />
      <path d="M31 43V26m0 8c-5-7-10-8-15-7 2 6 7 9 15 9m0-4c3-7 8-10 14-10-1 7-6 11-14 12" fill="none" stroke="#fffdf3" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.8" />
      <path d="M12 17c5-5 12-8 20-8m-15 13c4-3 8-4 13-4" fill="none" stroke="#e6efd3" strokeLinecap="round" strokeWidth="2" opacity=".9" />
    </svg>
  );
}

function FieldIllustration() {
  return (
    <svg className="as-auth-illustration" viewBox="0 0 600 310" role="img" aria-labelledby="field-art-title">
      <title id="field-art-title">A growing plant above layered fields beneath a changing-weather forecast</title>
      <defs>
        <linearGradient id="field-sky" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor="#285c4b" />
          <stop offset="1" stopColor="#173d35" />
        </linearGradient>
        <linearGradient id="field-ground" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#9fbd83" />
          <stop offset="1" stopColor="#557b5f" />
        </linearGradient>
      </defs>
      <rect width="600" height="310" rx="28" fill="url(#field-sky)" />
      <circle cx="470" cy="72" r="31" fill="#e9c878" opacity=".95" />
      <path d="M410 82c20-17 43-17 63 0M394 65c31-28 66-28 98 0" fill="none" stroke="#d6e5c4" strokeLinecap="round" strokeWidth="3" opacity=".55" />
      <path d="M0 204c89-34 155-28 240-5 103 29 179 28 360-13v124H0z" fill="#6f9970" />
      <path d="M0 231c112-35 186-22 275 4 95 27 188 28 325-3v78H0z" fill="url(#field-ground)" />
      <path d="M0 267c101-24 183-16 270 8 107 29 216 27 330-1v36H0z" fill="#d0d79c" opacity=".85" />
      <path d="M0 280c116-22 186-13 278 8 108 25 218 24 322 1" fill="none" stroke="#f2edc8" strokeWidth="2" opacity=".75" />
      <path d="M287 217V105m0 66c-22-31-45-38-70-34 9 28 31 43 70 44m0-36c15-34 38-48 69-46-7 34-28 52-69 57" fill="none" stroke="#f3f5dc" strokeLinecap="round" strokeLinejoin="round" strokeWidth="8" />
      <path d="M286 111c-4-25-3-39 4-55" fill="none" stroke="#f3f5dc" strokeLinecap="round" strokeWidth="7" />
      <path d="M256 134c-4-25-17-40-39-45 0 27 13 45 39 52m48-16c11-24 29-34 53-32-7 25-24 39-51 43" fill="#b5cf96" stroke="#f3f5dc" strokeLinejoin="round" strokeWidth="4" />
      <path d="M91 115c-16 22-18 40-7 55m34-60c-5 17-3 32 7 45m343 34c-2-22 4-40 20-54m26 72c-7-23-4-41 10-57" fill="none" stroke="#d8e6c6" strokeLinecap="round" strokeWidth="3" opacity=".5" />
      <circle cx="87" cy="92" r="4" fill="#f4ead0" opacity=".8" />
      <circle cx="133" cy="71" r="3" fill="#f4ead0" opacity=".6" />
      <circle cx="176" cy="100" r="4" fill="#f4ead0" opacity=".7" />
    </svg>
  );
}

export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <a className="as-skip" href="#main">Skip to main content</a>
      <main id="main" tabIndex={-1} className="as-auth">
        <div className="as-auth__frame">
          <aside className="as-auth__story" aria-labelledby="auth-story-title">
            <a className="as-auth__brand" href="/" aria-label="AgriSense Kenya home">
              <BrandMark />
              <span className="as-auth__brand-name">AgriSense<span>KENYA</span></span>
            </a>
            <div className="as-auth__story-copy">
              <p className="as-auth__eyebrow">AGRI INTELLIGENCE</p>
              <h1 id="auth-story-title">A better view<br />of your season.</h1>
              <p>Crop health and flood risk, in one clear view.</p>
            </div>
            <FieldIllustration />
          </aside>
          <section className="as-auth__content" aria-label="Account access">
            <div className="as-auth__mobile-brand">
              <BrandMark />
              <span className="as-auth__brand-name">AgriSense<span>KENYA</span></span>
            </div>
            {children}
          </section>
        </div>
      </main>
    </>
  );
}
