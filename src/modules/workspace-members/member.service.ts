import { env } from "../../config/env.js";
import { logger } from "../../utils/logger.js";
import { AppError } from "../../utils/response.js";
import { randomToken, sha256 } from "../../utils/crypto.js";
import { recordAudit } from "../audit-logs/audit.service.js";
import { ROLE_RANK, type WorkspaceRole } from "../workspaces/workspace.types.js";
import { Workspace } from "../workspaces/workspace.model.js";
import { WorkspaceMember } from "./member.model.js";
import { sendEmail } from "../notifications/notification.sender.js";

type Assignable = "admin" | "member" | "viewer";
interface Actor { id: string; role: WorkspaceRole; ip?: string }

/** Owners manage everyone; admins may only manage members/viewers. */
function assertCanManage(actor: Actor, targetRole: WorkspaceRole, newRole?: Assignable) {
  if (targetRole === "owner") throw new AppError(403, "The workspace owner cannot be modified");
  if (actor.role !== "owner") {
    if (ROLE_RANK[targetRole] >= ROLE_RANK[actor.role]) throw new AppError(403, "Insufficient permissions");
    if (newRole && ROLE_RANK[newRole] >= ROLE_RANK[actor.role]) throw new AppError(403, "Only the owner can grant this role");
  }
}

export async function listMembers(workspaceId: string) {
  return WorkspaceMember.find({ workspaceId }).sort({ createdAt: 1 });
}

export async function invite(workspaceId: string, actor: Actor, input: { email: string; role: Assignable }) {
  assertCanManage(actor, "member", input.role);
  const workspace = await Workspace.findById(workspaceId);
  if (!workspace) throw new AppError(404, "Workspace not found");
  const count = await WorkspaceMember.countDocuments({ workspaceId });
  const existing = await WorkspaceMember.findOne({ workspaceId, email: input.email });
  if (existing?.status === "active") throw new AppError(409, "User is already a member");
  if (!existing && count >= (workspace.limits?.maxMembers ?? 5)) throw new AppError(403, "Workspace member limit reached");

  const token = randomToken();
  const fields = {
    role: input.role, status: "invited" as const, invitedBy: actor.id,
    inviteTokenHash: sha256(token), inviteExpiresAt: new Date(Date.now() + 7 * 24 * 3600_000),
  };
  const member = existing
    ? Object.assign(existing, fields)
    : new WorkspaceMember({ workspaceId, email: input.email, ...fields });
  await member.save();
  const link = `${env.FRONTEND_URL}/invitations/accept?token=${encodeURIComponent(token)}`;
  let emailSent = false;
  if (env.SEND_VERIFICATION_EMAIL) try {
    const sent = await sendEmail(input.email, "Workspace invitation", `You were invited to a workspace.\nAccept: ${link}\n\nToken: ${token}`);
    emailSent = !("skipped" in sent);
  } catch (err) {
    // The invitation is already saved; inviting the same address again resends it.
    logger.error({ err, email: input.email }, "Failed to send invitation email");
  }
  if (env.NODE_ENV !== "production") logger.info({ email: input.email, token }, "Workspace invite token (dev only)");
  await recordAudit({ actorId: actor.id, workspaceId, action: "member.invited", targetType: "member", targetId: member.id, metadata: { email: input.email, role: input.role }, ip: actor.ip });
  // Without an email, the inviter shares the link by hand. Accepting still requires the invited address.
  return { member, emailSent, inviteLink: emailSent ? undefined : link };
}

export async function acceptInvite(user: { id: string; email: string }, token: string, ip?: string) {
  const member = await WorkspaceMember.findOne({
    inviteTokenHash: sha256(token), status: "invited", inviteExpiresAt: { $gt: new Date() },
  }).select("+inviteTokenHash");
  if (!member) throw new AppError(400, "Invalid or expired invitation");
  if (member.email !== user.email.toLowerCase()) throw new AppError(403, "This invitation was sent to a different email");
  member.userId = user.id as never;
  member.status = "active";
  member.set({ inviteTokenHash: undefined, inviteExpiresAt: undefined });
  await member.save();
  await recordAudit({ actorId: user.id, workspaceId: String(member.workspaceId), action: "member.joined", targetType: "member", targetId: member.id, ip });
  return member;
}

async function findTarget(workspaceId: string, memberId: string) {
  const member = await WorkspaceMember.findOne({ _id: memberId, workspaceId });
  if (!member) throw new AppError(404, "Member not found");
  return member;
}

export async function changeRole(workspaceId: string, memberId: string, actor: Actor, role: Assignable) {
  const member = await findTarget(workspaceId, memberId);
  if (String(member.userId) === actor.id) throw new AppError(400, "You cannot change your own role");
  assertCanManage(actor, member.role as WorkspaceRole, role);
  const previous = member.role;
  member.role = role;
  await member.save();
  await recordAudit({ actorId: actor.id, workspaceId, action: "member.role_changed", targetType: "member", targetId: memberId, metadata: { from: previous, to: role }, ip: actor.ip });
  return member;
}

export async function removeMember(workspaceId: string, memberId: string, actor: Actor) {
  const member = await findTarget(workspaceId, memberId);
  const isSelf = String(member.userId) === actor.id;
  if (member.role === "owner") throw new AppError(403, "The workspace owner cannot be removed");
  if (!isSelf) assertCanManage(actor, member.role as WorkspaceRole);
  await member.deleteOne();
  await recordAudit({ actorId: actor.id, workspaceId, action: isSelf ? "member.left" : "member.removed", targetType: "member", targetId: memberId, metadata: { email: member.email }, ip: actor.ip });
}
