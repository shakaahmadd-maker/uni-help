import { Router, Request, Response } from "express";
import bcrypt from "bcryptjs";
import { prisma, getIsDatabaseConfigured } from "../db.js";
import {
  validateBody,
  registerAdminSchema,
  updateAdminSchema,
  VALID_ADMIN_ROLES,
} from "../middleware/validation.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { Role } from "@prisma/client";

const router = Router();

let roleEnumSynced = false;

async function ensureRoleEnumAndColumns(): Promise<void> {
  if (roleEnumSynced || !getIsDatabaseConfigured()) return;
  try {
    for (const roleName of VALID_ADMIN_ROLES) {
      try {
        await prisma.$executeRawUnsafe(
          `ALTER TYPE "Role" ADD VALUE IF NOT EXISTS '${roleName}'`
        );
      } catch (_e) {}
    }
    try {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isVerified" BOOLEAN NOT NULL DEFAULT true`
      );
    } catch (_e) {}
    roleEnumSynced = true;
  } catch (err) {
    console.warn("[Admins API] Enum/column check note:", err);
  }
}

// Disable caching on all admin credential routes
router.use((_req: Request, res: Response, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  next();
});

// Super Admins and Admins can manage staff credentials
router.use(requireAuth, requireRole([Role.SUPER_ADMIN, Role.ADMIN]));

// GET /api/admin/credentials
router.get("/", async (_req: Request, res: Response) => {
  try {
    if (!getIsDatabaseConfigured()) {
      return res.status(503).json({
        success: false,
        error: {
          code: "DB_UNCONFIGURED",
          message: "PostgreSQL database is not configured. Check DATABASE_URL.",
        },
      });
    }

    await ensureRoleEnumAndColumns();

    const admins = await prisma.user.findMany({
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        createdAt: true,
        lastLoginAt: true,
      },
      orderBy: { createdAt: "asc" },
    });

    return res.json({
      success: true,
      data: admins,
    });
  } catch (error: any) {
    console.error("Error retrieving admin accounts:", error);
    return res.status(500).json({
      success: false,
      error: {
        code: "FETCH_FAILED",
        message: error?.message || "Failed to retrieve admin accounts",
      },
    });
  }
});

// POST /api/admin/credentials
router.post("/", validateBody(registerAdminSchema), async (req: Request, res: Response) => {
  try {
    if (!getIsDatabaseConfigured()) {
      return res.status(503).json({
        success: false,
        error: {
          code: "DB_UNCONFIGURED",
          message: "PostgreSQL database is not configured. Check DATABASE_URL.",
        },
      });
    }

    await ensureRoleEnumAndColumns();

    const { email, password, name, role } = req.body;
    const emailLower = email.toLowerCase().trim();

    const existing = await prisma.user.findUnique({
      where: { email: emailLower },
    });

    if (existing) {
      return res.status(409).json({
        success: false,
        error: { code: "ALREADY_EXISTS", message: "An account with this email already exists" },
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const user = await prisma.user.create({
      data: {
        email: emailLower,
        passwordHash,
        name: name?.trim() || emailLower.split("@")[0],
        role: role as Role,
        isActive: true,
        isVerified: true,
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
    });

    return res.status(201).json({
      success: true,
      data: user,
    });
  } catch (error: any) {
    console.error("Error provisioning admin account:", error);
    return res.status(500).json({
      success: false,
      error: {
        code: "CREATE_FAILED",
        message: error?.message || "Failed to provision staff account",
      },
    });
  }
});

// PATCH /api/admin/credentials/:id (supports lookup by user UUID or email)
router.patch("/:id", validateBody(updateAdminSchema), async (req: Request, res: Response) => {
  try {
    if (!getIsDatabaseConfigured()) {
      return res.status(503).json({
        success: false,
        error: {
          code: "DB_UNCONFIGURED",
          message: "PostgreSQL database is not configured. Check DATABASE_URL.",
        },
      });
    }

    await ensureRoleEnumAndColumns();

    const rawIdentifier = decodeURIComponent(String(req.params.id || "")).trim();
    const { password, role, name, isActive } = req.body;

    const existing = await prisma.user.findFirst({
      where: {
        OR: [{ id: rawIdentifier }, { email: rawIdentifier.toLowerCase() }],
      },
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Staff account not found" },
      });
    }

    const data: Record<string, any> = {};
    if (password && typeof password === "string" && password.length >= 6) {
      data.passwordHash = await bcrypt.hash(password, 12);
    }
    if (role) {
      data.role = role as Role;
    }
    if (name !== undefined) {
      data.name = String(name).trim();
    }
    if (isActive !== undefined) {
      data.isActive = Boolean(isActive);
    }

    if (Object.keys(data).length === 0) {
      return res.status(400).json({
        success: false,
        error: { code: "VALIDATION_ERROR", message: "No valid fields provided to update" },
      });
    }

    const updated = await prisma.user.update({
      where: { id: existing.id },
      data,
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        updatedAt: true,
      },
    });

    return res.json({
      success: true,
      data: updated,
    });
  } catch (error: any) {
    console.error("Error updating admin account:", error);
    return res.status(500).json({
      success: false,
      error: {
        code: "UPDATE_FAILED",
        message: error?.message || "Failed to update staff account",
      },
    });
  }
});

// DELETE /api/admin/credentials/:id (supports lookup by user UUID or email)
router.delete("/:id", async (req: Request, res: Response) => {
  try {
    if (!getIsDatabaseConfigured()) {
      return res.status(503).json({
        success: false,
        error: {
          code: "DB_UNCONFIGURED",
          message: "PostgreSQL database is not configured. Check DATABASE_URL.",
        },
      });
    }

    const rawIdentifier = decodeURIComponent(String(req.params.id || "")).trim();

    const existing = await prisma.user.findFirst({
      where: {
        OR: [{ id: rawIdentifier }, { email: rawIdentifier.toLowerCase() }],
      },
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Staff account not found" },
      });
    }

    if (
      req.user?.id === existing.id ||
      req.user?.email?.toLowerCase() === existing.email.toLowerCase()
    ) {
      return res.status(400).json({
        success: false,
        error: {
          code: "SELF_DELETION",
          message: "You cannot delete your own active administrator account",
        },
      });
    }

    if (existing.email.toLowerCase() === "admin@unihelp.com") {
      return res.status(400).json({
        success: false,
        error: {
          code: "PROTECTED_ACCOUNT",
          message: "The default master administrator account cannot be deleted",
        },
      });
    }

    await prisma.user.delete({
      where: { id: existing.id },
    });

    return res.json({
      success: true,
      data: { message: "Staff account deleted successfully", deletedId: existing.id },
    });
  } catch (error: any) {
    console.error("Error deleting admin account:", error);
    return res.status(500).json({
      success: false,
      error: {
        code: "DELETE_FAILED",
        message: error?.message || "Failed to delete staff account",
      },
    });
  }
});

export default router;
