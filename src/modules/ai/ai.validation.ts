import { z } from "zod";
export const aiResponseSchema = z.object({
  summary: z.string(),
  possibleCauses: z.array(z.object({ cause: z.string(), confidence: z.number().min(0).max(1), evidence: z.array(z.string()) })).default([]),
  recommendations: z.array(z.string()).default([]),
  severity: z.enum(["info","low","medium","high","critical"]),
});
export type AiResponse = z.infer<typeof aiResponseSchema>;
