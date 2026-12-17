import type { RequestHandler } from "express";
import { AppError } from "../../utils/response.js";
import { objectId } from "../../utils/validation.js";
import { WorkspaceMember } from "../workspace-members/member.model.js";
import { ROLE_RANK, type WorkspaceRole } from "./workspace.types.js";

async function enforce(workspaceId: string, userId: string, min: WorkspaceRole) {
  const membership = await WorkspaceMember.findOne({ workspaceId, userId, status: "active" });
  // Non-members get 404 so the existence of other tenants' workspaces is not revealed.
  if (!membership) throw new AppError(404, "Workspace not found");
  if (ROLE_RANK[membership.role as WorkspaceRole] < ROLE_RANK[min]) throw new AppError(403, "Insufficient permissions");
  return membership.role as WorkspaceRole;
}

/** Workspace id from the :workspaceId route param (already validated). */
export const requireWorkspaceRole = (min: WorkspaceRole): RequestHandler => async (req, _res, next) => {
  const id = req.params.workspaceId as string;
  req.workspace = { id, role: await enforce(id, req.user!.id, min) };
  next();
};

/** Workspace id from the X-Workspace-Id header, for flat resource routes like /websites. */
export const requireWorkspaceHeader = (min: WorkspaceRole): RequestHandler => async (req, _res, next) => {
  const parsed = objectId.safeParse(req.get("x-workspace-id"));
  if (!parsed.success) throw new AppError(400, "A valid X-Workspace-Id header is required");
  req.workspace = { id: parsed.data, role: await enforce(parsed.data, req.user!.id, min) };
  next();
};
