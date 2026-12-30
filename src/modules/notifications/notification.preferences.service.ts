import { NotificationPreference, NotificationDelivery } from "./notification.model.js";
import { paginationMeta } from "../../utils/pagination.js";
import { AppError } from "../../utils/response.js";
import { sendEmail, sendTelegram, getTelegramBot } from "./notification.sender.js";
import { seal, open } from "../../utils/secretBox.js";

interface Ctx { workspaceId: string; userId: string }

/** Client-safe shape: the stored token is removed. */
export function toPublicPreferences(pref: { toObject(): Record<string, any> }) {
  const { telegramBotToken: _secret, ...rest } = pref.toObject();
  return rest;
}

export async function getPreferences(ctx: Ctx) {
  const existing = await NotificationPreference.findOne({ workspaceId: ctx.workspaceId, userId: ctx.userId });
  if (existing) return existing;
  return NotificationPreference.create({ workspaceId: ctx.workspaceId, userId: ctx.userId });
}
export async function updatePreferences(ctx: Ctx, input: Record<string, any>) {
  const pref = await getPreferences(ctx);
  const { telegramBotToken, ...rest } = input;
  if (telegramBotToken === null) {
    pref.set({ telegramBotToken: undefined, telegramBotUsername: undefined });
  } else if (telegramBotToken) {
    const username = await getTelegramBot(telegramBotToken).catch(() => {
      throw new AppError(502, "Could not reach Telegram. Try again.");
    });
    if (!username) throw new AppError(400, "Telegram rejected this bot token");
    pref.set({ telegramBotToken: seal(telegramBotToken), telegramBotUsername: username });
  }
  for (const [k,v] of Object.entries(rest)) {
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
    else {
      const pref = await NotificationPreference.findOne({ workspaceId: d.workspaceId, userId: d.userId }).select("+telegramBotToken");
      await sendTelegram(d.target, `${d.subject ?? "Notification"}\n\n${d.body}`, pref?.telegramBotToken ? open(pref.telegramBotToken) : undefined);
    }
    d.status = "sent"; d.sentAt = new Date(); d.error = undefined; d.attempts = (d.attempts ?? 0) + 1;
    await d.save();
  } catch (err) {
    d.status = "failed"; d.error = String((err as Error).message ?? err).slice(0, 300); d.attempts = (d.attempts ?? 0) + 1;
    await d.save();
    // A provider rejecting the message is not a server bug: tell the caller why it failed.
    throw new AppError(502, d.error);
  }
  return d;
}
