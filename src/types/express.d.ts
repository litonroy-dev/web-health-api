import type { SystemRole } from "../modules/users/user.types.js";
import type { WorkspaceRole } from "../modules/workspaces/workspace.types.js";

declare global {
  namespace Express {
    interface Request {
      user?: { id: string; email: string; systemRole: SystemRole };
      workspace?: { id: string; role: WorkspaceRole };
    }
  }
}
export {};
