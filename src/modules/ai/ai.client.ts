import { env } from "../../config/env.js";
import { logger } from "../../utils/logger.js";
import { aiResponseSchema, type AiResponse } from "./ai.validation.js";

function extractJson(text: string) {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("AI response did not contain JSON");
  return JSON.parse(m[0]);
}

// The second model takes over when the first stays overloaded.
const MODELS = ["gemini-3.8-flash", "gemini-3.5-flash-lite"];
const ATTEMPTS_PER_MODEL = 2;
const BUSY = [429, 500, 503];
const TIMEOUT_MS = 60_000;

/** Sends the request, retrying while Gemini is busy and switching model when it stays busy or too slow. */
async function callGemini(body: string, retryDelayMs: number) {
  let status: number | string = 0;
  for (const model of MODELS) {
    for (let attempt = 1; attempt <= ATTEMPTS_PER_MODEL; attempt++) {
      let res: Response;
      try {
        res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY!)}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (err) {
        if ((err as Error).name !== "TimeoutError") throw err;
        status = "timeout";
        logger.warn({ model, attempt }, "Gemini timed out");
        break; // asking the same slow model again would only double the wait
      }
      if (res.ok) return res;
      status = res.status;
      const detail = (await res.text()).slice(0, 200);
      if (!BUSY.includes(status)) throw new Error(`Gemini request failed: ${status} ${detail}`);
      logger.warn({ model, status, attempt }, "Gemini is busy");
      await new Promise((r) => setTimeout(r, retryDelayMs * attempt));
    }
  }
  throw new Error(`The AI service is busy right now (${status}). Please try again in a few minutes.`);
}

export async function generateAiAnalysis(prompt: string, { retryDelayMs = 2_000 } = {}): Promise<AiResponse> {
  if (!env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is not configured");
  const res = await callGemini(JSON.stringify({
    contents: [{ role: "user", parts: [{ text: `${prompt}\n\nReturn ONLY valid JSON with keys: summary, possibleCauses[{cause,confidence,evidence[]}], recommendations[], severity(one of info|low|medium|high|critical).` }] }],
    generationConfig: { temperature: 0.2, responseMimeType: "application/json" },
  }), retryDelayMs);
  const json = await res.json() as any;
  const text = json?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? "";
  const parsed = aiResponseSchema.safeParse(extractJson(text));
  if (!parsed.success) throw new Error(`AI response validation failed: ${parsed.error.message}`);
  return parsed.data;
}
