import { Request, Response, NextFunction } from "express";
import { Role } from "@prisma/client";

const STAFF_ROLES = new Set<string>([
  "SUPER_ADMIN",
  "ADMIN",
  "ADMISSIONS_COACH",
  "VISA_SPECIALIST",
  "OPERATIONS_LEAD",
  "COUNSELOR",
]);

/**
 * Middleware ensuring the authenticated user is an authorized staff/admin member.
 * Allows SUPER_ADMIN, ADMIN, ADMISSIONS_COACH, VISA_SPECIALIST, OPERATIONS_LEAD, COUNSELOR
 * to manage stories, submissions, and student vaults after authenticating via JWT.
 */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      error: { code: "UNAUTHORIZED", message: "Authentication required" },
    });
  }

  const roleStr = String(req.user.role || "");
  if (!STAFF_ROLES.has(roleStr)) {
    return res.status(403).json({
      success: false,
      error: {
        code: "FORBIDDEN",
        message: "Access denied: Authorized staff privileges required",
      },
    });
  }

  next();
}

/**
 * Strict middleware restricting sensitive operations (like managing admin accounts
 * or publishing extension builds) to SUPER_ADMIN and ADMIN roles only.
 */
export function requireSuperOrAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      error: { code: "UNAUTHORIZED", message: "Authentication required" },
    });
  }

  const role = req.user.role;
  const isTopAdmin =
    role === Role.ADMIN ||
    role === Role.SUPER_ADMIN ||
    String(role) === "ADMIN" ||
    String(role) === "SUPER_ADMIN";

  if (!isTopAdmin) {
    return res.status(403).json({
      success: false,
      error: {
        code: "FORBIDDEN",
        message: "Access denied: Super Admin or Admin privileges required",
      },
    });
  }

  next();
}
