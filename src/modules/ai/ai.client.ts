import { env } from "../../config/env.js";
import { aiResponseSchema, type AiResponse } from "./ai.validation.js";

function extractJson(text: string) {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("AI response did not contain JSON");
  return JSON.parse(m[0]);
}

export async function generateAiAnalysis(prompt: string): Promise<AiResponse> {
  if (!env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is not configured");
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: `${prompt}\n\nReturn ONLY valid JSON with keys: summary, possibleCauses[{cause,confidence,evidence[]}], recommendations[], severity(one of info|low|medium|high|critical).` }] }],
      generationConfig: { temperature: 0.2, responseMimeType: "application/json" },
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Gemini request failed: ${res.status} ${(await res.text()).slice(0,200)}`);
  const json = await res.json() as any;
  const text = json?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? "";
  const parsed = aiResponseSchema.safeParse(extractJson(text));
  if (!parsed.success) throw new Error(`AI response validation failed: ${parsed.error.message}`);
  return parsed.data;
}
