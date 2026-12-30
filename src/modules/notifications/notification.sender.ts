import { env } from "../../config/env.js";
import { logger } from "../../utils/logger.js";
import { NotificationDelivery } from "./notification.model.js";

export async function sendEmail(to: string, subject: string, text: string) {
  if (!env.BREVO_API_KEY) {
    logger.info({ to, subject }, "Email skipped (BREVO_API_KEY not set)");
    return { skipped: true as const };
  }
  if (!env.BREVO_SENDER_EMAIL) {
    throw new Error("BREVO_SENDER_EMAIL must be configured to send email with Brevo");
  }
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": env.BREVO_API_KEY, "content-type": "application/json" },
    body: JSON.stringify({
      sender: { name: env.BREVO_SENDER_NAME, email: env.BREVO_SENDER_EMAIL },
      to: [{ email: to }], subject, textContent: text,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Brevo failed: ${res.status} ${(await res.text()).slice(0,200)}`);
  return { ok: true as const };
}

/** Returns the bot's username, or null when Telegram rejects the token. */
export async function getTelegramBot(token: string) {
  const res = await fetch(`https://api.telegram.org/bot${token}/getMe`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) return null;
  const body = (await res.json()) as { result?: { username?: string } };
  return body.result?.username ?? null;
}

/** Sends through the user's own bot when a token is given, otherwise through the app's bot. */
export async function sendTelegram(chatId: string, text: string, botToken?: string) {
  const token = botToken ?? env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    logger.info({ chatId }, "Telegram skipped (TELEGRAM_BOT_TOKEN not set)");
    return { skipped: true as const };
  }
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Telegram failed: ${res.status} ${(await res.text()).slice(0,200)}`);
  return { ok: true as const };
}
