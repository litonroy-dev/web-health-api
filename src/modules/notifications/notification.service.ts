import { NotificationPreference, NotificationDelivery } from "./notification.model.js";
import { WorkspaceMember } from "../workspace-members/member.model.js";
import { User } from "../users/user.model.js";
import { sendEmail, sendTelegram } from "./notification.sender.js";
import { open } from "../../utils/secretBox.js";
import type { NotificationPayload } from "../../jobs/notification.jobs.js";

const sevRank = { info:0, low:1, medium:2, high:3, critical:4 } as const;
const eventPrefKey: Record<string, string> = {
  "monitor.down": "monitorDown",
  "monitor.recovered": "monitorRecovered",
  "ssl.expiring": "sslExpiring",
  "domain.expiring": "domainExpiring",
  "seo.completed": "seoCompleted",
  "seo.critical": "criticalSeo",
  "performance.degraded": "performanceDrop",
  "incident.created": "incidentCreated",
  "incident.resolved": "incidentResolved",
  "incident.acknowledged": "incidentAcknowledged",
  "security.alert": "securityAlert",
};

// A recovery notice is filtered like the alert it closes, so whoever hears "down" also hears "recovered".
const filterAs: Partial<Record<string, keyof typeof sevRank>> = { "monitor.recovered": "high", "incident.resolved": "high", "incident.acknowledged": "high" };

function passesSeverity(payload: NotificationPayload, min: keyof typeof sevRank) {
  // Opt-in event: switching its toggle on is enough.
  if (payload.event === "seo.completed") return true;
  return sevRank[filterAs[payload.event] ?? payload.severity] >= sevRank[min];
}

function eventEnabled(pref: any, event: string) {
  const key = eventPrefKey[event];
  if (!key) return true;
  const v = pref?.events?.[key];
  return v === undefined ? true : Boolean(v);
}

export async function processNotification(payload: NotificationPayload) {
  const members = await WorkspaceMember.find({ workspaceId: payload.workspaceId }).select("userId");
  const userIds = members.map((m) => m.userId);
  const users = await User.find({ _id: { $in: userIds } }).select("_id email name");
  let delivered = 0;
  const failures: unknown[] = [];
  for (const user of users) {
    const pref = await NotificationPreference.findOne({ workspaceId: payload.workspaceId, userId: user._id }).select("+telegramBotToken");
    if (!eventEnabled(pref, payload.event)) continue;
    const min = (pref?.minSeverity ?? "low") as keyof typeof sevRank;
    if (!passesSeverity(payload, min)) continue;
    const cooldownMin = pref?.cooldownMinutes ?? 30;
    const cooldownSince = new Date(Date.now() - cooldownMin * 60_000);

    if ((pref?.emailEnabled ?? true) && user.email) {
      const dedupeKey = `${payload.dedupeKey}:email:${user._id}`;
      const recent = await NotificationDelivery.findOne({ dedupeKey, createdAt: { $gte: cooldownSince }, status: { $in: ["sent","queued"] } });
      if (!recent) {
        const d = await NotificationDelivery.create({ workspaceId: payload.workspaceId, userId: user._id, channel:"email", event: payload.event, target: user.email, subject: payload.subject, body: payload.body, dedupeKey, status:"queued" });
        try { await sendEmail(user.email, payload.subject, payload.body); d.status="sent"; d.sentAt=new Date(); d.attempts=(d.attempts??0)+1; await d.save(); delivered++; }
        catch (err) { d.status="failed"; d.error=String((err as Error).message ?? err).slice(0,300); d.attempts=(d.attempts??0)+1; await d.save(); failures.push(err); }
      }
    }

    const chatId = pref?.telegramChatId;
    if ((pref?.telegramEnabled ?? false) && chatId) {
      const dedupeKey = `${payload.dedupeKey}:tg:${user._id}`;
      const recent = await NotificationDelivery.findOne({ dedupeKey, createdAt: { $gte: cooldownSince }, status: { $in: ["sent","queued"] } });
      if (!recent) {
        const d = await NotificationDelivery.create({ workspaceId: payload.workspaceId, userId: user._id, channel:"telegram", event: payload.event, target: chatId, subject: payload.subject, body: payload.body, dedupeKey, status:"queued" });
        try { await sendTelegram(chatId, `${payload.subject}\n\n${payload.body}`, pref?.telegramBotToken ? open(pref.telegramBotToken) : undefined); d.status="sent"; d.sentAt=new Date(); d.attempts=(d.attempts??0)+1; await d.save(); delivered++; }
        catch (err) { d.status="failed"; d.error=String((err as Error).message ?? err).slice(0,300); d.attempts=(d.attempts??0)+1; await d.save(); failures.push(err); }
      }
    }
  }
  // Every channel was attempted; surface a failure afterwards so the job can retry the failed one.
  if (failures.length) throw failures[0];
  return { delivered };
}
