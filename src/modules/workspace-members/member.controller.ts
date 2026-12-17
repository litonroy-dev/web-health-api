import type { Request, RequestHandler } from "express";
import { ok } from "../../utils/response.js";
import * as members from "./member.service.js";

const actor = (req: Request) => ({ id: req.user!.id, role: req.workspace!.role, ip: req.ip });
const wid = (req: Request) => req.params.workspaceId as string;
const mid = (req: Request) => req.params.memberId as string;

export const list: RequestHandler = async (req, res) => ok(res, { members: await members.listMembers(wid(req)) });
export const invite: RequestHandler = async (req, res) =>
  ok(res, { member: await members.invite(wid(req), actor(req), req.body) }, "Invitation created", 201);
export const accept: RequestHandler = async (req, res) =>
  ok(res, { member: await members.acceptInvite(req.user!, req.body.token, req.ip) }, "Invitation accepted");
export const changeRole: RequestHandler = async (req, res) =>
  ok(res, { member: await members.changeRole(wid(req), mid(req), actor(req), req.body.role) }, "Role updated");
export const remove: RequestHandler = async (req, res) => {
  await members.removeMember(wid(req), mid(req), actor(req));
  ok(res, {}, "Member removed");
};
