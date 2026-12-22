import { Request, Response, NextFunction } from "express";
import { vaultStore } from "../lib/vaultStorage.js";
import { requireAuth } from "./auth.js";

export interface AuthenticatedExtensionToken {
  id: string;
  label: string;
  counselorName: string;
}

declare global {
  namespace Express {
    interface Request {
      extensionToken?: AuthenticatedExtensionToken;
    }
  }
}

function isAllowedExtensionOrigin(origin: string): boolean {
  const lower = origin.toLowerCase().trim();
  if (lower.startsWith("chrome-extension://")) {
    // Validate chrome extension ID format (32 lowercase letters a-p, or valid extension host)
    return /^chrome-extension:\/\/[a-z0-9_-]+$/i.test(lower);
  }
  if (
    lower === "https://unihelpconsultants.com" ||
    lower === "https://www.unihelpconsultants.com" ||
    lower.startsWith("http://localhost:") ||
    lower.startsWith("http://127.0.0.1:") ||
    lower.endsWith(".run.app")
  ) {
    return true;
  }
  const extraOrigins = (process.env.EXTENSION_ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return extraOrigins.includes(lower);
}

/**
 * Dedicated CORS middleware for /api/extension/* endpoints.
 * Explicitly permits chrome-extension://* origins and trusted site origins (never wildcard *).
 */
export function extensionCorsMiddleware(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin;

  if (origin && isAllowedExtensionOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept");
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition, Content-Type, Content-Length");
    res.setHeader("Access-Control-Max-Age", "86400");
  }

  if (req.method === "OPTIONS") {
    if (origin && !isAllowedExtensionOrigin(origin)) {
      return res.status(403).json({
        success: false,
        error: { code: "CORS_FORBIDDEN", message: "Origin not permitted for Extension API" },
      });
    }
    return res.sendStatus(204);
  }

  next();
}

/**
 * Verifies Authorization: Bearer <token> against active ExtensionApiToken hashes.
 */
export async function requireExtensionToken(req: Request, res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        error: {
          code: "UNAUTHORIZED",
          message: "Missing Authorization: Bearer <token> header for Extension API",
        },
      });
    }

    const rawToken = authHeader.slice(7).trim();
    const verified = await vaultStore.verifyExtensionToken(rawToken);
    if (!verified) {
      return res.status(401).json({
        success: false,
        error: {
          code: "INVALID_EXTENSION_TOKEN",
          message: "Extension API token is invalid or has been revoked",
        },
      });
    }

    req.extensionToken = {
      id: verified.id,
      label: verified.label,
      counselorName: verified.counselorName,
    };

    next();
  } catch (err) {
    console.error("[ExtensionAuth] Token verification error:", err);
    return res.status(500).json({
      success: false,
      error: { code: "AUTH_ERROR", message: "Failed to verify extension API token" },
    });
  }
}

/**
 * Verifies EITHER a Chrome Extension Bearer token OR a logged-in Counselor/Admin JWT.
 * Used for GET /api/extension/latest and GET /api/extension/releases/:id/download.
 */
export async function requireExtensionOrCounselorAuth(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        error: {
          code: "UNAUTHORIZED",
          message: "Missing Authorization: Bearer <token> header",
        },
      });
    }

    const rawToken = authHeader.slice(7).trim();
    const verifiedExt = await vaultStore.verifyExtensionToken(rawToken);
    if (verifiedExt) {
      req.extensionToken = {
        id: verifiedExt.id,
        label: verifiedExt.label,
        counselorName: verifiedExt.counselorName,
      };
      return next();
    }

    // Fall back to Counselor / Admin JWT authentication
    return requireAuth(req, res, next);
  } catch (err) {
    console.error("[ExtensionAuth] Combined auth verification error:", err);
    return res.status(500).json({
      success: false,
      error: { code: "AUTH_ERROR", message: "Failed to verify authorization credentials" },
    });
  }
}
