import { Request, Response, NextFunction } from "express";
import { z, ZodSchema } from "zod";

export const VALID_ADMIN_ROLES = [
  "SUPER_ADMIN",
  "ADMIN",
  "ADMISSIONS_COACH",
  "VISA_SPECIALIST",
  "OPERATIONS_LEAD",
  "COUNSELOR",
] as const;

export type ValidAdminRole = (typeof VALID_ADMIN_ROLES)[number];

/**
 * Normalizes both canonical Prisma enum roles (e.g. "ADMISSIONS_COACH")
 * and human-readable UI labels (e.g. "Admissions Coach", "Visa Compliance Officer")
 * into a valid Prisma Role enum value.
 */
export function normalizeAdminRole(input: unknown): ValidAdminRole {
  const raw = String(input ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  if ((VALID_ADMIN_ROLES as readonly string[]).includes(raw)) {
    return raw as ValidAdminRole;
  }

  if (raw.includes("SUPER")) return "SUPER_ADMIN";
  if (raw === "ADMIN" || raw.includes("ADMINISTRATOR")) return "ADMIN";
  if (raw.includes("VISA")) return "VISA_SPECIALIST";
  if (raw.includes("OPERATION") || raw.includes("BRANCH") || raw.includes("DIRECTOR")) {
    return "OPERATIONS_LEAD";
  }
  if (raw.includes("COACH") || raw.includes("ADMISSION")) return "ADMISSIONS_COACH";
  if (raw.includes("ADVISOR") || raw.includes("COUNSELOR")) return "COUNSELOR";

  return "ADMIN";
}

export function validateBody(schema: ZodSchema) {
  return (req: Request, res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message:
            result.error.errors
              .map((e: any) => (e.path.length ? `${e.path.join(".")}: ${e.message}` : e.message))
              .join("; ") || "Request validation failed",
          details: result.error.errors.map((e: any) => ({
            field: e.path.join("."),
            message: e.message,
          })),
        },
      });
    }
    req.body = result.data;
    next();
  };
}

export const submissionCreateSchema = z.object({
  name: z.string().min(2, "Name must be at least 2 characters").max(100),
  email: z.string().email("Valid email required").max(128),
  phone: z.string().max(30).optional().default(""),
  city: z.string().max(100).optional().default(""),
  service: z.string().max(120).optional().default("General Academic Query"),
  message: z.string().max(3000).optional().default(""),
  status: z.enum(["NEW", "CONTACTED", "RESOLVED", "DELETED"]).optional().default("NEW"),
});

export const submissionUpdateSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  email: z.string().email().max(128).optional(),
  phone: z.string().max(30).optional(),
  city: z.string().max(100).optional(),
  service: z.string().max(120).optional(),
  message: z.string().max(3000).optional(),
  status: z.enum(["NEW", "CONTACTED", "RESOLVED", "DELETED"]).optional(),
  notes: z.string().max(5000).optional(),
});

export const loginSchema = z.object({
  email: z.string().email("Valid email required"),
  password: z.string().min(6, "Password must be at least 6 characters"),
});

export const registerAdminSchema = z.object({
  email: z.string().trim().email("Valid email required"),
  password: z.string().min(6, "Password must be at least 6 characters").max(128),
  name: z.string().max(100).optional(),
  role: z
    .string()
    .optional()
    .transform((val) => (val ? normalizeAdminRole(val) : "ADMIN")),
});

export const updateAdminSchema = z.object({
  password: z.string().min(6, "Password must be at least 6 characters").max(128).optional(),
  name: z.string().max(100).optional(),
  role: z
    .string()
    .optional()
    .transform((val) => (val ? normalizeAdminRole(val) : undefined)),
  isActive: z.boolean().optional(),
});

export const storySchema = z.object({
  name: z.string().min(2).max(100),
  maskedName: z.string().max(80).optional(),
  city: z.string().min(2).max(100),
  stream: z.string().min(2).max(150),
  review: z.string().min(10).max(5000),
  rating: z.number().int().min(1).max(5).default(5),
  clientPic: z.string().max(20_000_000).optional().default(""),
  visaStamp: z.string().max(20_000_000).optional().default(""),
  stampId: z.string().max(100).optional().default(""),
  visaGrantDate: z.string().max(100).optional().default(""),
  isPublished: z.boolean().optional().default(true),
  displayOrder: z.number().int().optional().default(0),
});
