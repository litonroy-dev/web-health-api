import { User } from "./user.model.js";

export const toPublicUser = (u: { _id: unknown; name: string; email: string; systemRole?: string | null; status?: string | null; emailVerified?: boolean | null; createdAt?: Date }) => ({
  id: String(u._id),
  name: u.name,
  email: u.email,
  systemRole: u.systemRole,
  status: u.status,
  emailVerified: u.emailVerified,
  createdAt: u.createdAt,
});

export const findById = (id: string) => User.findById(id);
export const findByEmail = (email: string) => User.findOne({ email: email.toLowerCase() });
