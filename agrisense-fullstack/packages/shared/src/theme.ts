/**
 * Design tokens shared by the web and mobile UI libraries.
 * Accessibility: every text/background pair below meets WCAG AA (4.5:1) or better.
 * Risk is never conveyed by colour alone: the UI always prints the class name too.
 */
export const colors = {
  bg: "#F6F8F5",
  surface: "#FFFFFF",
  text: "#14231A",
  textMuted: "#4A5A50", // 7.2:1 on surface
  border: "#B9C4BC",
  primary: "#1F5E3D", // 7.6:1 against white text
  primaryText: "#FFFFFF",
  primaryPressed: "#174A30",
  danger: "#A12A1F", // 7.1:1 on surface
  dangerBg: "#FDECEA",
  focus: "#0B57D0",
  risk: {
    Normal: { fg: "#14532D", bg: "#DCFCE7" },
    Watch: { fg: "#5F4300", bg: "#FEF3C7" },
    Alert: { fg: "#7A2E00", bg: "#FFE4CC" },
    Severe: { fg: "#7F1010", bg: "#FEE2E2" },
  },
  riskSolid: {
    Normal: "#2E7D32",
    Watch: "#F9A825",
    Alert: "#EF6C00",
    Severe: "#C62828",
  },
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 6, md: 10, lg: 16 } as const;
/** Minimum touch/click target in px (WCAG 2.2 recommends 44). */
export const minTarget = 48;
export const fontSize = { sm: 14, md: 16, lg: 18, xl: 22, xxl: 28 } as const;
