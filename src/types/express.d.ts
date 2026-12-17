import type { SystemRole } from "../modules/users/user.types.js";

declare global {
  namespace Express {
    interface Request {
      user?: { id: string; email: string; systemRole: SystemRole };
    }
  }
}
export {};
