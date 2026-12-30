import { z } from "zod";
export const updatePrefSchema = z.object({
  emailEnabled: z.boolean().optional(),
  telegramEnabled: z.boolean().optional(),
  telegramChatId: z.string().trim().min(1).max(100).nullable().optional(),
  telegramBotToken: z.string().trim().regex(/^\d{5,}:[A-Za-z0-9_-]{30,}$/, "Not a valid bot token").nullable().optional(),
  minSeverity: z.enum(["info","low","medium","high","critical"]).optional(),
  cooldownMinutes: z.number().int().min(0).max(1440).optional(),
  events: z.object({
    monitorDown: z.boolean().optional(), monitorRecovered: z.boolean().optional(), sslExpiring: z.boolean().optional(),
    domainExpiring: z.boolean().optional(), seoCompleted: z.boolean().optional(), criticalSeo: z.boolean().optional(),
    performanceDrop: z.boolean().optional(), incidentCreated: z.boolean().optional(), incidentResolved: z.boolean().optional(),
    incidentAcknowledged: z.boolean().optional(),
    securityAlert: z.boolean().optional(),
  }).partial().optional(),
}).refine((v)=>Object.keys(v).length>0,"Nothing to update");
