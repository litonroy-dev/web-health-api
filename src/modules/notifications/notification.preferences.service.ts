import { NotificationPreference, NotificationDelivery } from "./notification.model.js";
import { paginationMeta } from "../../utils/pagination.js";
import { AppError } from "../../utils/response.js";
import { sendEmail, sendTelegram } from "./notification.sender.js";

interface Ctx { workspaceId: string; userId: string }

export async function getPreferences(ctx: Ctx) {
  const existing = await NotificationPreference.findOne({ workspaceId: ctx.workspaceId, userId: ctx.userId });
  if (existing) return existing;
  return NotificationPreference.create({ workspaceId: ctx.workspaceId, userId: ctx.userId });
}
export async function updatePreferences(ctx: Ctx, input: Record<string, any>) {
  const pref = await getPreferences(ctx);
  for (const [k,v] of Object.entries(input)) {
    if (k === "events" && v && typeof v === "object") { for (const [ek,ev] of Object.entries(v as any)) pref.set(`events.${ek}`, ev); }
    else pref.set(k, v);
  }
  await pref.save();
  return pref;
}
export async function listDeliveries(ctx: Ctx, q: { page:number; limit:number }) {
  const filter = { workspaceId: ctx.workspaceId };
  const [items,total] = await Promise.all([
    NotificationDelivery.find(filter).sort({ createdAt:-1 }).skip((q.page-1)*q.limit).limit(q.limit),
    NotificationDelivery.countDocuments(filter),
  ]);
  return { items, pagination: paginationMeta(q.page,q.limit,total) };
}

export async function retryDelivery(ctx: Ctx, id: string) {
  const d = await NotificationDelivery.findOne({ _id: id, workspaceId: ctx.workspaceId });
  if (!d) throw new AppError(404, "Delivery not found");
  if (d.status === "sent") return d;
  try {
    if (d.channel === "email") await sendEmail(d.target, d.subject ?? "Notification", d.body);
    else await sendTelegram(d.target, `${d.subject ?? "Notification"}\n\n${d.body}`);
    d.status = "sent"; d.sentAt = new Date(); d.error = undefined; d.attempts = (d.attempts ?? 0) + 1;
    await d.save();
  } catch (err) {
    d.status = "failed"; d.error = String((err as Error).message ?? err).slice(0, 300); d.attempts = (d.attempts ?? 0) + 1;
    await d.save();
    throw err;
  }
  return d;
}
