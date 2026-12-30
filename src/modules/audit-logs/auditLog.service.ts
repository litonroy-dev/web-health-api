import { paginationMeta } from "../../utils/pagination.js";
import { AuditLog } from "./auditLog.model.js";

export async function listWorkspaceAuditLogs(workspaceId: string, q: { page: number; limit: number; action?: string }) {
  const filter: Record<string, unknown> = { workspaceId };
  if (q.action) filter.action = q.action;
  const [items, total] = await Promise.all([
    AuditLog.find(filter)
      .sort({ createdAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .populate("actorId", "name email"),
    AuditLog.countDocuments(filter),
  ]);
  return { items, pagination: paginationMeta(q.page, q.limit, total) };
}
