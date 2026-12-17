export const RISK_CLASSES = ["Normal", "Watch", "Alert", "Severe"] as const;
export type RiskClass = (typeof RISK_CLASSES)[number];
export type Hazard = "none" | "drought" | "flood";

export interface User {
  id: number;
  email: string;
  fullName: string;
  organisation: string | null;
  role: "viewer" | "analyst" | "admin";
  createdAt: string;
  lastLoginAt: string | null;
}

export interface AuthResponse {
  user: User;
  token: string;
  expiresAt: string;
}

export interface VerificationNotice {
  verificationRequired: true;
  email: string;
}

export interface ModelRun {
  id: number;
  dataSource: string;
  isSynthetic: boolean;
  pilotArea: string;
  runAt: string;
  latestDekad: string;
  forecastTarget: string;
  nZones: number;
  modelAlgorithm: string;
  trainingRows: number | null;
  testRows: number | null;
  testRmse: number | null;
  cvPinballLoss: number | null;
  skillVsClimatology: number | null;
  intervalCoverage80: number | null;
  eventF1: number | null;
}

export interface ZoneRisk {
  zoneId: string;
  lat: number;
  lon: number;
  croplandFrac: number;
  riskClass: RiskClass;
  riskLevel: number;
  hazard: Hazard;
  riskScore: number;
  droughtScore: number;
  floodScore: number;
  ndviQ10: number;
  ndviQ50: number;
  ndviQ90: number;
  fcZ: number;
  rainRatio30: number;
  obsDate: string;
  targetDate: string;
}

export interface DashboardSummary {
  run: ModelRun | null;
  riskCounts: Record<RiskClass, number>;
  alertCount: number;
  zoneCount: number;
  topZones: ZoneRisk[];
}

export interface HistoryPoint {
  obsDate: string;
  riskScore: number;
  riskClass: RiskClass;
  ndviQ50: number;
}

export interface AlertMessage {
  zoneId: string;
  riskClass: RiskClass;
  hazard: Hazard;
  riskScore: number;
  smsEn: string;
  smsSw: string;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    fields?: Record<string, string>;
  };
}
