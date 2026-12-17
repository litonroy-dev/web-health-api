import { logger } from "../../utils/logger.js";
import { AuditLog } from "./auditLog.model.js";

interface Entry {
  actorId?: string;
  workspaceId?: string;
  action: string;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
  ip?: string;
}

/** Never throws: a failing audit write must not break the user's request. */
export async function recordAudit(entry: Entry) {
  try {
    await AuditLog.create(entry);
  } catch (err) {
    logger.error({ err, action: entry.action }, "Failed to write audit log");
  }
}
