import { getQueue, QUEUE_NAMES } from "../queues/index.js";
export type NotificationEvent =
  | "monitor.down" | "monitor.recovered" | "ssl.expiring" | "domain.expiring"
  | "seo.completed" | "seo.critical" | "performance.degraded" | "incident.created" | "incident.resolved" | "incident.acknowledged" | "security.alert";

export interface NotificationPayload {
  workspaceId: string;
  event: NotificationEvent;
  severity: "info"|"low"|"medium"|"high"|"critical";
  subject: string;
  body: string;
  dedupeKey: string;
  meta?: Record<string, unknown>;
}

export async function enqueueNotification(payload: NotificationPayload) {
  await getQueue(QUEUE_NAMES.notification).add("notify", payload, { attempts: 4, backoff: { type: "exponential", delay: 10_000 }, removeOnComplete: { count: 200 } });
}
