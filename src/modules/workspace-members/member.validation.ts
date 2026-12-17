import { z } from "zod";
import { objectId } from "../../utils/validation.js";

const assignableRole = z.enum(["admin", "member", "viewer"]);
export const memberParams = z.object({ workspaceId: objectId, memberId: objectId });
export const inviteSchema = z.object({ email: z.string().trim().toLowerCase().email(), role: assignableRole });
export const changeRoleSchema = z.object({ role: assignableRole });
export const acceptSchema = z.object({ token: z.string().min(10).max(200) });
