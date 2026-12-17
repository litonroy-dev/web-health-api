export type CheckKind = "ssl" | "dns" | "domainExpiry";

export const PLAN_CHECK_SCHEDULES: Record<string, Record<CheckKind, number>> = {
  free: { ssl: 720, dns: 30, domainExpiry: 1440 },
  starter: { ssl: 360, dns: 15, domainExpiry: 720 },
  pro: { ssl: 180, dns: 10, domainExpiry: 360 },
  business: { ssl: 60, dns: 5, domainExpiry: 180 },
};

export const CHECK_LIMITS: Record<CheckKind, { min: number; max: number }> = {
  ssl: { min: 30, max: 10080 },
  dns: { min: 5, max: 1440 },
  domainExpiry: { min: 60, max: 10080 },
};
