import { Router, Request, Response } from "express";
import { prisma, getIsDatabaseConfigured } from "../db.js";

const router = Router();

// GET /api/health
// Always returns HTTP 200 JSON with both top-level `status: "ok"` (for Docker/Traefik probes)
// and `{ success: true, data: { status: "ok", database: ... } }` (for apiRequest client).
router.get("/", async (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const isDb = getIsDatabaseConfigured();
  const timestamp = new Date().toISOString();
  const uptime = process.uptime();

  try {
    if (!isDb) {
      const payload = {
        status: "ok",
        database: "local_storage",
        uptime,
        timestamp,
      };
      return res.status(200).json({
        success: true,
        ...payload,
        data: payload,
      });
    }

    // Check PostgreSQL connection
    await prisma.$queryRaw`SELECT 1`;
    const payload = {
      status: "ok",
      database: "connected",
      uptime,
      timestamp,
    };
    return res.status(200).json({
      success: true,
      ...payload,
      data: payload,
    });
  } catch (error: any) {
    console.warn("[Health Probe] PostgreSQL ping failed:", error?.message || error);
    const payload = {
      status: "ok",
      database: "disconnected",
      warning: "API is online, but PostgreSQL is not reachable. Please check DATABASE_URL.",
      uptime,
      timestamp,
    };
    return res.status(200).json({
      success: true,
      ...payload,
      data: payload,
    });
  }
});

export default router;
