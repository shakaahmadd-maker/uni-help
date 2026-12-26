import crypto from "crypto";
import { prisma, getIsDatabaseConfigured } from "../db.js";
import {
  ExtractedStudentProfile,
  ExtractedTranscriptData,
  DocumentOcrRecord,
  ApplicationLogEntry,
  ApplicationStatus,
  CaseTimelineEntry,
  CaseTimelineTag,
  CustomDocSlot,
  FollowUpReminder,
  VisaMilestones,
  VaultDocRecord,
  VaultProfileRecord,
  ExtensionTokenRecord,
  ExtensionReleaseRecord,
  normalizeExtractedJson,
  normalizeDocType,
  normalizeCustomDocSlots,
  normalizeApplicationStatus,
  normalizeApplicationLogEntry,
  normalizePortalUrl,
  normalizeTimelineTag,
  normalizeTimelineEntry,
  normalizeVisaMilestones,
  normalizeFollowUp,
  normalizeTranscriptData,
  normalizeDocumentOcrRecords,
  sanitizeFileName,
  extractWorkspaceMeta,
  attachWorkspaceMetaToJson,
  computeCoreReadiness,
  getVaultFileSizeBytes,
  deleteVaultFileFromDisk,
  deleteExtensionReleaseFromDisk,
  generateExtensionToken,
  hashExtensionToken,
  verifyTokenHashSafe,
  readFallbackVaultDb,
  writeFallbackVaultDb,
} from "./vaultTypes.js";

export * from "./vaultTypes.js";

let tablesVerified = false;

export async function ensureVaultTables(): Promise<void> {
  if (tablesVerified || !getIsDatabaseConfigured()) return;
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "StudentVaultProfile" (
        "id" TEXT NOT NULL,
        "studentId" TEXT NOT NULL,
        "userId" TEXT,
        "fullName" TEXT NOT NULL,
        "email" TEXT,
        "phone" TEXT,
        "extractedJson" JSONB NOT NULL DEFAULT '{}'::jsonb,
        "status" TEXT NOT NULL DEFAULT 'draft',
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "StudentVaultProfile_pkey" PRIMARY KEY ("id")
      );
    `);
    await prisma.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "StudentVaultProfile_studentId_key" ON "StudentVaultProfile"("studentId");
    `);
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "StudentVaultDoc" (
        "id" TEXT NOT NULL,
        "profileId" TEXT NOT NULL,
        "docType" TEXT NOT NULL,
        "fileName" TEXT NOT NULL,
        "mimeType" TEXT NOT NULL,
        "fileUrl" TEXT NOT NULL,
        "uploadedBy" TEXT NOT NULL,
        "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "StudentVaultDoc_pkey" PRIMARY KEY ("id"),
        CONSTRAINT "StudentVaultDoc_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "StudentVaultProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE
      );
    `);
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "ExtensionApiToken" (
        "id" TEXT NOT NULL,
        "label" TEXT NOT NULL,
        "tokenHash" TEXT NOT NULL,
        "counselorName" TEXT NOT NULL,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "lastUsedAt" TIMESTAMP(3),
        "isActive" BOOLEAN NOT NULL DEFAULT true,
        CONSTRAINT "ExtensionApiToken_pkey" PRIMARY KEY ("id")
      );
    `);
    await prisma.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "ExtensionApiToken_tokenHash_key" ON "ExtensionApiToken"("tokenHash");
    `);
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "ExtensionRelease" (
        "id" TEXT NOT NULL,
        "version" TEXT NOT NULL,
        "fileName" TEXT NOT NULL,
        "fileUrl" TEXT NOT NULL,
        "fileSizeBytes" INTEGER NOT NULL,
        "changelog" TEXT,
        "isLatest" BOOLEAN NOT NULL DEFAULT false,
        "uploadedBy" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "ExtensionRelease_pkey" PRIMARY KEY ("id")
      );
    `);
    await prisma.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "ExtensionRelease_version_key" ON "ExtensionRelease"("version");
    `);
    tablesVerified = true;
  } catch (err) {
    console.warn("[VaultStore] Table initialization check note:", err);
  }
}

function mapPrismaRelease(row: any): ExtensionReleaseRecord {
  return {
    id: row.id,
    version: row.version,
    fileName: row.fileName,
    fileUrl: row.fileUrl,
    fileSizeBytes: Number(row.fileSizeBytes || 0),
    changelog: row.changelog ?? null,
    isLatest: Boolean(row.isLatest),
    uploadedBy: row.uploadedBy ?? null,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
  };
}

function enrichDocRecord(d: any): VaultDocRecord {
  return {
    id: d.id,
    profileId: d.profileId,
    docType: d.docType,
    fileName: d.fileName,
    mimeType: d.mimeType,
    fileUrl: d.fileUrl,
    fileSizeBytes:
      typeof d.fileSizeBytes === "number" && d.fileSizeBytes > 0
        ? d.fileSizeBytes
        : getVaultFileSizeBytes(d.fileUrl),
    uploadedBy: d.uploadedBy,
    uploadedAt:
      d.uploadedAt instanceof Date ? d.uploadedAt.toISOString() : String(d.uploadedAt),
  };
}

function mapPrismaProfile(row: any): VaultProfileRecord {
  const documents = Array.isArray(row.documents) ? row.documents.map(enrichDocRecord) : [];
  const meta = extractWorkspaceMeta(row.extractedJson);
  const naDocTypes = Array.isArray(row.naDocTypes)
    ? row.naDocTypes.map((d: any) => normalizeDocType(String(d)))
    : meta.naDocTypes;
  const customDocSlots = Array.isArray(row.customDocSlots)
    ? normalizeCustomDocSlots(row.customDocSlots)
    : meta.customDocSlots;
  const applicationLogs = Array.isArray(row.applicationLogs)
    ? row.applicationLogs.map((l: any) => normalizeApplicationLogEntry(l))
    : meta.applicationLogs;
  const visaMilestones = Array.isArray(row.visaMilestones)
    ? normalizeVisaMilestones(row.visaMilestones)
    : meta.visaMilestones;
  const timeline = Array.isArray(row.timeline)
    ? row.timeline
        .map((t: any) => normalizeTimelineEntry(t))
        .filter((t: CaseTimelineEntry | null): t is CaseTimelineEntry => Boolean(t))
    : meta.timeline;
  const followUp =
    row.followUp !== undefined ? normalizeFollowUp(row.followUp) : meta.followUp;
  const transcriptData =
    row.transcriptData !== undefined
      ? normalizeTranscriptData(row.transcriptData)
      : normalizeTranscriptData(meta.transcriptData);
  const documentOcrRecords =
    row.documentOcrRecords !== undefined
      ? normalizeDocumentOcrRecords(row.documentOcrRecords)
      : normalizeDocumentOcrRecords(meta.documentOcrRecords);
  const portalPinHash =
    row.portalPinHash !== undefined ? row.portalPinHash : meta.portalPinHash || null;
  const portalPinUpdatedAt =
    row.portalPinUpdatedAt !== undefined
      ? row.portalPinUpdatedAt
      : meta.portalPinUpdatedAt || null;
  const portalLocked =
    row.portalLocked !== undefined ? Boolean(row.portalLocked) : Boolean(meta.portalLocked);

  return {
    id: row.id,
    studentId: row.studentId,
    userId: row.userId ?? null,
    fullName: row.fullName,
    email: row.email ?? null,
    phone: row.phone ?? null,
    extractedJson: normalizeExtractedJson(row.extractedJson, {
      fullName: row.fullName,
      email: row.email,
      phone: row.phone,
    }),
    naDocTypes,
    customDocSlots,
    applicationLogs,
    visaMilestones,
    timeline,
    followUp,
    transcriptData,
    documentOcrRecords,
    readiness: computeCoreReadiness(documents, naDocTypes, customDocSlots),
    portalAccess: {
      hasPin: Boolean(portalPinHash),
      pinUpdatedAt: portalPinUpdatedAt,
      locked: portalLocked,
    },
    portalPinHash,
    portalPinUpdatedAt,
    portalLocked,
    status: row.status === "verified" ? "verified" : "draft",
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
    documents,
  };
}

export const vaultStore = {
  async listProfiles(): Promise<Array<VaultProfileRecord & { docCount: number }>> {
    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      try {
        const rows = await (prisma as any).studentVaultProfile.findMany({
          include: {
            documents: {
              select: {
                id: true,
                profileId: true,
                docType: true,
                fileName: true,
                mimeType: true,
                uploadedBy: true,
                uploadedAt: true,
              },
              orderBy: { uploadedAt: "desc" },
            },
          },
          orderBy: { updatedAt: "desc" },
        });
        return rows.map((r: any) => {
          const mapped = mapPrismaProfile({
            ...r,
            documents: Array.isArray(r.documents)
              ? r.documents.map((d: any) => ({ ...d, fileUrl: "" }))
              : [],
          });
          return { ...mapped, docCount: mapped.documents.length };
        });
      } catch (err) {
        console.warn("[VaultStore] Prisma listProfiles fallback:", err);
      }
    }

    const db = readFallbackVaultDb();
    return [...db.profiles]
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .map((p) => {
        const mapped = mapPrismaProfile(p);
        return { ...mapped, docCount: mapped.documents.length };
      });
  },

  async findProfile(idOrStudentId: string): Promise<VaultProfileRecord | null> {
    const key = String(idOrStudentId || "").trim();
    if (!key) return null;

    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      try {
        const row = await (prisma as any).studentVaultProfile.findFirst({
          where: { OR: [{ id: key }, { studentId: key }] },
          include: { documents: { orderBy: { uploadedAt: "desc" } } },
        });
        return row ? mapPrismaProfile(row) : null;
      } catch (err) {
        console.warn("[VaultStore] Prisma findProfile fallback:", err);
      }
    }

    const db = readFallbackVaultDb();
    const found = db.profiles.find((p) => p.id === key || p.studentId === key) || null;
    return found ? mapPrismaProfile(found) : null;
  },

  async findProfileByEmail(email: string): Promise<VaultProfileRecord | null> {
    const clean = email.toLowerCase().trim();
    if (!clean) return null;

    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      try {
        const row = await (prisma as any).studentVaultProfile.findFirst({
          where: { email: { equals: clean, mode: "insensitive" } },
          include: { documents: { orderBy: { uploadedAt: "desc" } } },
        });
        return row ? mapPrismaProfile(row) : null;
      } catch (err) {
        console.warn("[VaultStore] Prisma findProfileByEmail fallback:", err);
      }
    }

    const db = readFallbackVaultDb();
    const found = db.profiles.find((p) => (p.email || "").toLowerCase().trim() === clean) || null;
    return found ? mapPrismaProfile(found) : null;
  },

  async findProfileByIdentifier(identifier: string): Promise<VaultProfileRecord | null> {
    const clean = String(identifier || "").trim();
    if (!clean) return null;
    const lower = clean.toLowerCase();

    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      try {
        const row = await (prisma as any).studentVaultProfile.findFirst({
          where: {
            OR: [
              { studentId: { equals: clean, mode: "insensitive" } },
              { email: { equals: lower, mode: "insensitive" } },
            ],
          },
          include: { documents: { orderBy: { uploadedAt: "desc" } } },
        });
        return row ? mapPrismaProfile(row) : null;
      } catch (err) {
        console.warn("[VaultStore] Prisma findProfileByIdentifier fallback:", err);
      }
    }

    const db = readFallbackVaultDb();
    const found =
      db.profiles.find(
        (p) =>
          (p.studentId || "").toLowerCase().trim() === lower ||
          (p.email || "").toLowerCase().trim() === lower
      ) || null;
    return found ? mapPrismaProfile(found) : null;
  },

  async upsertProfile(params: {
    studentId: string;
    fullName: string;
    email?: string | null;
    phone?: string | null;
    extractedJson?: Partial<ExtractedStudentProfile>;
    naDocTypes?: string[];
    customDocSlots?: CustomDocSlot[];
    applicationLogs?: ApplicationLogEntry[];
    visaMilestones?: VisaMilestones;
    timeline?: CaseTimelineEntry[];
    followUp?: FollowUpReminder | null;
    transcriptData?: ExtractedTranscriptData | null;
    documentOcrRecords?: Record<string, DocumentOcrRecord>;
    portalPinHash?: string | null;
    portalPinUpdatedAt?: string | null;
    portalLocked?: boolean;
    status?: "draft" | "verified";
    userId?: string | null;
  }): Promise<VaultProfileRecord> {
    const cleanStudentId = params.studentId.trim();
    const cleanName = params.fullName.trim() || "Student Applicant";
    const cleanEmail = params.email ? params.email.toLowerCase().trim() : null;
    const cleanPhone = params.phone ? params.phone.trim() : null;
    const status = params.status === "verified" ? "verified" : "draft";

    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      const existing = await (prisma as any).studentVaultProfile.findFirst({
        where: { OR: [{ id: cleanStudentId }, { studentId: cleanStudentId }] },
      });
      const existingMeta = extractWorkspaceMeta(existing?.extractedJson);
      const nextMeta = {
        naDocTypes:
          params.naDocTypes !== undefined
            ? params.naDocTypes.map((d) => normalizeDocType(d))
            : existingMeta.naDocTypes,
        customDocSlots:
          params.customDocSlots !== undefined
            ? normalizeCustomDocSlots(params.customDocSlots)
            : existingMeta.customDocSlots,
        applicationLogs:
          params.applicationLogs !== undefined
            ? params.applicationLogs.map((l) => normalizeApplicationLogEntry(l))
            : existingMeta.applicationLogs,
        visaMilestones:
          params.visaMilestones !== undefined
            ? normalizeVisaMilestones(params.visaMilestones)
            : existingMeta.visaMilestones,
        timeline:
          params.timeline !== undefined
            ? params.timeline
                .map((t) => normalizeTimelineEntry(t))
                .filter((t): t is CaseTimelineEntry => Boolean(t))
            : existingMeta.timeline,
        followUp:
          params.followUp !== undefined
            ? normalizeFollowUp(params.followUp)
            : existingMeta.followUp,
        transcriptData:
          params.transcriptData !== undefined
            ? normalizeTranscriptData(params.transcriptData)
            : existingMeta.transcriptData || null,
        documentOcrRecords:
          params.documentOcrRecords !== undefined
            ? normalizeDocumentOcrRecords(params.documentOcrRecords)
            : normalizeDocumentOcrRecords(existingMeta.documentOcrRecords),
        portalPinHash:
          params.portalPinHash !== undefined
            ? params.portalPinHash
            : existingMeta.portalPinHash || null,
        portalPinUpdatedAt:
          params.portalPinUpdatedAt !== undefined
            ? params.portalPinUpdatedAt
            : existingMeta.portalPinUpdatedAt || null,
        portalLocked:
          params.portalLocked !== undefined
            ? Boolean(params.portalLocked)
            : Boolean(existingMeta.portalLocked),
      };
      const mergedExtracted = normalizeExtractedJson(
        {
          ...(existing?.extractedJson && typeof existing.extractedJson === "object"
            ? existing.extractedJson
            : {}),
          ...(params.extractedJson || {}),
        },
        { fullName: cleanName, email: cleanEmail, phone: cleanPhone }
      );
      const storedJson = attachWorkspaceMetaToJson(mergedExtracted, nextMeta);

      const row = existing
        ? await (prisma as any).studentVaultProfile.update({
            where: { id: existing.id },
            data: {
              fullName: cleanName,
              ...(cleanEmail !== undefined && { email: cleanEmail }),
              ...(cleanPhone !== undefined && { phone: cleanPhone }),
              extractedJson: storedJson as any,
              ...(params.status && { status }),
            },
            include: { documents: { orderBy: { uploadedAt: "desc" } } },
          })
        : await (prisma as any).studentVaultProfile.create({
            data: {
              studentId: cleanStudentId,
              userId: params.userId || null,
              fullName: cleanName,
              email: cleanEmail,
              phone: cleanPhone,
              extractedJson: storedJson as any,
              status,
            },
            include: { documents: { orderBy: { uploadedAt: "desc" } } },
          });
      return mapPrismaProfile(row);
    }

    const db = readFallbackVaultDb();
    const now = new Date().toISOString();
    const idx = db.profiles.findIndex(
      (p) => p.id === cleanStudentId || p.studentId === cleanStudentId
    );
    if (idx !== -1) {
      const current = db.profiles[idx];
      const existingMeta = extractWorkspaceMeta(current.extractedJson);
      const nextNa =
        params.naDocTypes !== undefined
          ? params.naDocTypes.map((d) => normalizeDocType(d))
          : current.naDocTypes ?? existingMeta.naDocTypes;
      const nextCustomSlots =
        params.customDocSlots !== undefined
          ? normalizeCustomDocSlots(params.customDocSlots)
          : current.customDocSlots ?? existingMeta.customDocSlots;
      const nextLogs =
        params.applicationLogs !== undefined
          ? params.applicationLogs.map((l) => normalizeApplicationLogEntry(l))
          : (current.applicationLogs ?? existingMeta.applicationLogs).map((l) =>
              normalizeApplicationLogEntry(l)
            );
      const nextMilestones =
        params.visaMilestones !== undefined
          ? normalizeVisaMilestones(params.visaMilestones)
          : current.visaMilestones ?? existingMeta.visaMilestones;
      const nextTimeline =
        params.timeline !== undefined
          ? params.timeline
              .map((t) => normalizeTimelineEntry(t))
              .filter((t): t is CaseTimelineEntry => Boolean(t))
          : current.timeline ?? existingMeta.timeline;
      const nextFollowUp =
        params.followUp !== undefined
          ? normalizeFollowUp(params.followUp)
          : current.followUp !== undefined
          ? current.followUp
          : existingMeta.followUp;
      const nextTranscript =
        params.transcriptData !== undefined
          ? normalizeTranscriptData(params.transcriptData)
          : current.transcriptData !== undefined
          ? normalizeTranscriptData(current.transcriptData)
          : normalizeTranscriptData(existingMeta.transcriptData);
      const nextOcrRecords =
        params.documentOcrRecords !== undefined
          ? normalizeDocumentOcrRecords(params.documentOcrRecords)
          : current.documentOcrRecords !== undefined
          ? normalizeDocumentOcrRecords(current.documentOcrRecords)
          : normalizeDocumentOcrRecords(existingMeta.documentOcrRecords);

      const mergedExtracted = normalizeExtractedJson(
        { ...current.extractedJson, ...(params.extractedJson || {}) },
        {
          fullName: cleanName,
          email: cleanEmail ?? current.email,
          phone: cleanPhone ?? current.phone,
        }
      );
      const updated: VaultProfileRecord = {
        ...current,
        fullName: cleanName || current.fullName,
        email: cleanEmail !== null ? cleanEmail : current.email,
        phone: cleanPhone !== null ? cleanPhone : current.phone,
        extractedJson: mergedExtracted,
        naDocTypes: nextNa,
        customDocSlots: nextCustomSlots,
        applicationLogs: nextLogs,
        visaMilestones: nextMilestones,
        timeline: nextTimeline,
        followUp: nextFollowUp,
        transcriptData: nextTranscript,
        documentOcrRecords: nextOcrRecords,
        portalPinHash:
          params.portalPinHash !== undefined
            ? params.portalPinHash
            : current.portalPinHash ?? existingMeta.portalPinHash ?? null,
        portalPinUpdatedAt:
          params.portalPinUpdatedAt !== undefined
            ? params.portalPinUpdatedAt
            : current.portalPinUpdatedAt ?? existingMeta.portalPinUpdatedAt ?? null,
        portalLocked:
          params.portalLocked !== undefined
            ? Boolean(params.portalLocked)
            : current.portalLocked !== undefined
            ? Boolean(current.portalLocked)
            : Boolean(existingMeta.portalLocked),
        status: params.status ? status : current.status,
        updatedAt: now,
      };
      db.profiles[idx] = updated;
      writeFallbackVaultDb(db);
      return mapPrismaProfile(updated);
    }

    const nextNa = (params.naDocTypes || []).map((d) => normalizeDocType(d));
    const nextCustomSlots = normalizeCustomDocSlots(params.customDocSlots);
    const nextLogs = (params.applicationLogs || []).map((l) => normalizeApplicationLogEntry(l));
    const nextMilestones = normalizeVisaMilestones(params.visaMilestones);
    const nextTimeline = (params.timeline || [])
      .map((t) => normalizeTimelineEntry(t))
      .filter((t): t is CaseTimelineEntry => Boolean(t));
    const nextFollowUp = normalizeFollowUp(params.followUp);
    const nextTranscript = normalizeTranscriptData(params.transcriptData);
    const nextOcrRecords = normalizeDocumentOcrRecords(params.documentOcrRecords);
    const created: VaultProfileRecord = {
      id: `vp_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
      studentId: cleanStudentId,
      userId: params.userId || null,
      fullName: cleanName,
      email: cleanEmail,
      phone: cleanPhone,
      extractedJson: normalizeExtractedJson(params.extractedJson || {}, {
        fullName: cleanName,
        email: cleanEmail,
        phone: cleanPhone,
      }),
      naDocTypes: nextNa,
      customDocSlots: nextCustomSlots,
      applicationLogs: nextLogs,
      visaMilestones: nextMilestones,
      timeline: nextTimeline,
      followUp: nextFollowUp,
      transcriptData: nextTranscript,
      documentOcrRecords: nextOcrRecords,
      portalPinHash: params.portalPinHash ?? null,
      portalPinUpdatedAt: params.portalPinUpdatedAt ?? null,
      portalLocked: Boolean(params.portalLocked),
      status,
      updatedAt: now,
      documents: [],
    };
    db.profiles.unshift(created);
    writeFallbackVaultDb(db);
    return mapPrismaProfile(created);
  },

  async addDocument(params: {
    profileId: string;
    docType: string;
    fileName: string;
    mimeType: string;
    fileUrl: string;
    uploadedBy: "student" | "counselor";
  }): Promise<VaultDocRecord> {
    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      const doc = await (prisma as any).studentVaultDoc.create({
        data: {
          profileId: params.profileId,
          docType: params.docType,
          fileName: params.fileName,
          mimeType: params.mimeType,
          fileUrl: params.fileUrl,
          uploadedBy: params.uploadedBy,
        },
      });
      await (prisma as any).studentVaultProfile.update({
        where: { id: params.profileId },
        data: { updatedAt: new Date() },
      });
      return enrichDocRecord(doc);
    }

    const db = readFallbackVaultDb();
    const profile = db.profiles.find((p) => p.id === params.profileId);
    if (!profile) {
      throw new Error("Student vault profile not found.");
    }
    const now = new Date().toISOString();
    const doc: VaultDocRecord = {
      id: `vd_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
      profileId: profile.id,
      docType: params.docType,
      fileName: params.fileName,
      mimeType: params.mimeType,
      fileUrl: params.fileUrl,
      fileSizeBytes: getVaultFileSizeBytes(params.fileUrl),
      uploadedBy: params.uploadedBy,
      uploadedAt: now,
    };
    profile.documents.unshift(doc);
    profile.updatedAt = now;
    writeFallbackVaultDb(db);
    return enrichDocRecord(doc);
  },

  async findDocument(docId: string): Promise<VaultDocRecord | null> {
    const cleanId = String(docId || "").trim();
    if (!cleanId) return null;

    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      try {
        const doc = await (prisma as any).studentVaultDoc.findUnique({
          where: { id: cleanId },
        });
        if (!doc) return null;
        return {
          id: doc.id,
          profileId: doc.profileId,
          docType: doc.docType,
          fileName: doc.fileName,
          mimeType: doc.mimeType,
          fileUrl: doc.fileUrl,
          uploadedBy: doc.uploadedBy,
          uploadedAt:
            doc.uploadedAt instanceof Date ? doc.uploadedAt.toISOString() : String(doc.uploadedAt),
        };
      } catch (err) {
        console.warn("[VaultStore] Prisma findDocument fallback:", err);
      }
    }

    const db = readFallbackVaultDb();
    for (const p of db.profiles) {
      const found = p.documents.find((d) => d.id === cleanId);
      if (found) return found;
    }
    return null;
  },

  async updateDocument(
    docId: string,
    updates: { docType?: string; fileName?: string }
  ): Promise<VaultDocRecord | null> {
    const cleanId = String(docId || "").trim();
    if (!cleanId) return null;
    const nextDocType = updates.docType ? normalizeDocType(updates.docType) : undefined;
    const nextFileName =
      typeof updates.fileName === "string" && updates.fileName.trim()
        ? sanitizeFileName(updates.fileName)
        : undefined;

    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      const existing = await (prisma as any).studentVaultDoc.findUnique({
        where: { id: cleanId },
      });
      if (!existing) return null;
      const updated = await (prisma as any).studentVaultDoc.update({
        where: { id: cleanId },
        data: {
          ...(nextDocType ? { docType: nextDocType } : {}),
          ...(nextFileName ? { fileName: nextFileName } : {}),
        },
      });
      await (prisma as any).studentVaultProfile.update({
        where: { id: existing.profileId },
        data: { updatedAt: new Date() },
      });
      return enrichDocRecord(updated);
    }

    const db = readFallbackVaultDb();
    for (const p of db.profiles) {
      const doc = p.documents.find((d) => d.id === cleanId);
      if (doc) {
        if (nextDocType) doc.docType = nextDocType;
        if (nextFileName) doc.fileName = nextFileName;
        p.updatedAt = new Date().toISOString();
        writeFallbackVaultDb(db);
        return enrichDocRecord(doc);
      }
    }
    return null;
  },

  async addApplicationLog(
    idOrStudentId: string,
    entry: Partial<Omit<ApplicationLogEntry, "id" | "status">> & {
      university: string;
      status?: string;
    }
  ): Promise<VaultProfileRecord | null> {
    const profile = await this.findProfile(idOrStudentId);
    if (!profile) return null;

    const now = new Date().toISOString();
    const logItem = normalizeApplicationLogEntry({
      ...entry,
      id: `app_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      appliedAt: entry.appliedAt || now,
      forwardedDate: entry.forwardedDate || now.slice(0, 10),
      status: normalizeApplicationStatus(entry.status || "Forwarded"),
    });

    const timelineEntry: CaseTimelineEntry = {
      id: `tl_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      tag: "Application",
      text: `Logged application: ${logItem.university}${logItem.program ? ` — ${logItem.program}` : ""} (${logItem.status}).`,
      createdAt: now,
      author: logItem.counselorName || undefined,
    };

    const nextLogs = [logItem, ...(profile.applicationLogs || [])].slice(0, 200);
    const nextTimeline = [timelineEntry, ...(profile.timeline || [])].slice(0, 200);
    return this.upsertProfile({
      studentId: profile.studentId,
      fullName: profile.fullName,
      email: profile.email,
      phone: profile.phone,
      extractedJson: profile.extractedJson,
      naDocTypes: profile.naDocTypes,
      applicationLogs: nextLogs,
      visaMilestones: profile.visaMilestones,
      timeline: nextTimeline,
      followUp: profile.followUp,
      status: profile.status,
    });
  },

  async addApplicationLogsBulk(
    idOrStudentId: string,
    entries: Array<
      Partial<Omit<ApplicationLogEntry, "id" | "status">> & {
        university: string;
        status?: string;
      }
    >,
    author?: string
  ): Promise<VaultProfileRecord | null> {
    const profile = await this.findProfile(idOrStudentId);
    if (!profile) return null;
    if (!entries || entries.length === 0) return profile;

    const now = new Date().toISOString();
    const newItems = entries
      .filter((e) => e && String(e.university || "").trim().length > 0)
      .slice(0, 100)
      .map((entry) =>
        normalizeApplicationLogEntry({
          ...entry,
          id: `app_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
          appliedAt: entry.appliedAt || now,
          forwardedDate: entry.forwardedDate || now.slice(0, 10),
          counselorName: entry.counselorName || author || "Counselor",
          status: normalizeApplicationStatus(entry.status || "Forwarded"),
        })
      );

    if (newItems.length === 0) return profile;

    const timelineEntry: CaseTimelineEntry = {
      id: `tl_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      tag: "Application",
      text: `Bulk imported ${newItems.length} application${newItems.length > 1 ? "s" : ""} via CSV (${newItems
        .slice(0, 3)
        .map((i) => i.university)
        .join(", ")}${newItems.length > 3 ? ` +${newItems.length - 3} more` : ""}).`,
      createdAt: now,
      author: author || undefined,
    };

    const nextLogs = [...newItems, ...(profile.applicationLogs || [])].slice(0, 200);
    const nextTimeline = [timelineEntry, ...(profile.timeline || [])].slice(0, 200);
    return this.upsertProfile({
      studentId: profile.studentId,
      fullName: profile.fullName,
      email: profile.email,
      phone: profile.phone,
      extractedJson: profile.extractedJson,
      naDocTypes: profile.naDocTypes,
      applicationLogs: nextLogs,
      visaMilestones: profile.visaMilestones,
      timeline: nextTimeline,
      followUp: profile.followUp,
      status: profile.status,
    });
  },

  async batchUpdateApplicationLogs(
    idOrStudentId: string,
    params: {
      logIds: string[];
      action: "status" | "delete" | "portal";
      status?: ApplicationStatus | string;
      portalUrl?: string;
      portalType?: string;
      portalUsername?: string;
      portalPassword?: string;
    },
    author?: string
  ): Promise<VaultProfileRecord | null> {
    const profile = await this.findProfile(idOrStudentId);
    if (!profile) return null;
    const idSet = new Set(params.logIds || []);
    if (idSet.size === 0) return profile;

    const existingLogs = profile.applicationLogs || [];
    const now = new Date().toISOString();
    let nextLogs = existingLogs;
    let timelineText = "";
    let timelineStudentVisible = true;

    if (params.action === "delete") {
      const removedCount = existingLogs.filter((l) => idSet.has(l.id)).length;
      nextLogs = existingLogs.filter((l) => !idSet.has(l.id));
      if (removedCount > 0) {
        timelineText = `Removed ${removedCount} application${removedCount > 1 ? "s" : ""} in bulk.`;
      }
    } else if (params.action === "portal") {
      const cleanPortalUrl =
        params.portalUrl !== undefined ? normalizePortalUrl(params.portalUrl) : undefined;
      const cleanPortalType =
        typeof params.portalType === "string" && params.portalType.trim()
          ? params.portalType.trim().slice(0, 80)
          : undefined;
      const cleanPortalUsername =
        params.portalUsername !== undefined
          ? String(params.portalUsername).trim().slice(0, 200)
          : undefined;
      const hasPasswordUpdate = params.portalPassword !== undefined;
      let changedCount = 0;
      nextLogs = existingLogs.map((l) => {
        if (!idSet.has(l.id)) return l;
        changedCount++;
        return normalizeApplicationLogEntry({
          ...l,
          ...(cleanPortalUrl !== undefined ? { portalUrl: cleanPortalUrl } : {}),
          ...(cleanPortalType ? { portalType: cleanPortalType } : {}),
          ...(cleanPortalUsername !== undefined ? { portalUsername: cleanPortalUsername } : {}),
          ...(hasPasswordUpdate ? { portalPassword: params.portalPassword } : {}),
        });
      });
      if (changedCount > 0) {
        timelineStudentVisible = false;
        const credNote =
          hasPasswordUpdate || cleanPortalUsername !== undefined ? " & login details" : "";
        timelineText = `Saved application portal${cleanPortalType ? ` (${cleanPortalType})` : ""} link${credNote} for ${changedCount} selected program${changedCount > 1 ? "s" : ""}.`;
      }
    } else if (params.action === "status" && params.status) {
      const nextStatus = normalizeApplicationStatus(params.status);
      let changedCount = 0;
      nextLogs = existingLogs.map((l) => {
        if (!idSet.has(l.id)) return l;
        changedCount++;
        return normalizeApplicationLogEntry({ ...l, status: nextStatus });
      });
      if (changedCount > 0) {
        timelineText = `Bulk updated ${changedCount} application${changedCount > 1 ? "s" : ""} → ${nextStatus}.`;
      }
    }

    let nextTimeline = profile.timeline || [];
    if (timelineText) {
      nextTimeline = [
        {
          id: `tl_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
          tag: "Application" as CaseTimelineTag,
          text: timelineText,
          createdAt: now,
          author: author || undefined,
          studentVisible: timelineStudentVisible,
        },
        ...nextTimeline,
      ].slice(0, 200);
    }

    return this.upsertProfile({
      studentId: profile.studentId,
      fullName: profile.fullName,
      email: profile.email,
      phone: profile.phone,
      extractedJson: profile.extractedJson,
      naDocTypes: profile.naDocTypes,
      applicationLogs: nextLogs,
      visaMilestones: profile.visaMilestones,
      timeline: nextTimeline,
      followUp: profile.followUp,
      status: profile.status,
    });
  },

  async updateApplicationLog(
    idOrStudentId: string,
    logId: string,
    patch: Partial<{
      university: string;
      program: string;
      country: string;
      intake: string;
      portalType: string;
      portalUrl: string;
      portalUsername: string;
      portalPassword: string;
      forwardedDate: string;
      deadline: string;
      notes: string;
      status: ApplicationStatus | string;
    }>,
    author?: string
  ): Promise<VaultProfileRecord | null> {
    const profile = await this.findProfile(idOrStudentId);
    if (!profile) return null;

    const existingLogs = profile.applicationLogs || [];
    const idx = existingLogs.findIndex((l) => l.id === logId);
    if (idx === -1) return null;

    const current = existingLogs[idx];
    const nextStatus =
      patch.status !== undefined ? normalizeApplicationStatus(patch.status) : current.status;

    const updatedLog = normalizeApplicationLogEntry({
      ...current,
      ...patch,
      id: current.id,
      appliedAt: current.appliedAt,
      status: nextStatus,
    });

    const nextLogs = [...existingLogs];
    nextLogs[idx] = updatedLog;

    let nextTimeline = profile.timeline || [];
    if (patch.status !== undefined && nextStatus !== current.status) {
      const tlItem: CaseTimelineEntry = {
        id: `tl_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
        tag: "Application",
        text: `Status updated for ${updatedLog.university}${updatedLog.program ? ` (${updatedLog.program})` : ""} → ${nextStatus}.`,
        createdAt: new Date().toISOString(),
        author: author || undefined,
      };
      nextTimeline = [tlItem, ...nextTimeline].slice(0, 200);
    }

    return this.upsertProfile({
      studentId: profile.studentId,
      fullName: profile.fullName,
      email: profile.email,
      phone: profile.phone,
      extractedJson: profile.extractedJson,
      naDocTypes: profile.naDocTypes,
      applicationLogs: nextLogs,
      visaMilestones: profile.visaMilestones,
      timeline: nextTimeline,
      followUp: profile.followUp,
      status: profile.status,
    });
  },

  async addTimelineEntry(
    idOrStudentId: string,
    entry: {
      tag?: CaseTimelineTag | string;
      text: string;
      author?: string;
      studentVisible?: boolean;
    }
  ): Promise<VaultProfileRecord | null> {
    const profile = await this.findProfile(idOrStudentId);
    if (!profile) return null;
    const cleanText = String(entry.text || "").trim().slice(0, 1000);
    if (!cleanText) return profile;

    const tlItem: CaseTimelineEntry = {
      id: `tl_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      tag: normalizeTimelineTag(entry.tag),
      text: cleanText,
      createdAt: new Date().toISOString(),
      author: entry.author ? String(entry.author).trim().slice(0, 120) : undefined,
      studentVisible: entry.studentVisible === false ? false : true,
    };

    const nextTimeline = [tlItem, ...(profile.timeline || [])].slice(0, 200);
    return this.upsertProfile({
      studentId: profile.studentId,
      fullName: profile.fullName,
      email: profile.email,
      phone: profile.phone,
      extractedJson: profile.extractedJson,
      naDocTypes: profile.naDocTypes,
      applicationLogs: profile.applicationLogs,
      visaMilestones: profile.visaMilestones,
      timeline: nextTimeline,
      followUp: profile.followUp,
      status: profile.status,
    });
  },

  async setStudentPortalAccess(
    idOrStudentId: string,
    params: {
      pinHash?: string | null;
      pinUpdatedAt?: string | null;
      locked?: boolean;
      timelineNote?: string;
      author?: string;
    }
  ): Promise<VaultProfileRecord | null> {
    const profile = await this.findProfile(idOrStudentId);
    if (!profile) return null;

    let nextTimeline = profile.timeline || [];
    if (params.timelineNote) {
      nextTimeline = [
        {
          id: `tl_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
          tag: "General" as CaseTimelineTag,
          text: params.timelineNote,
          createdAt: new Date().toISOString(),
          author: params.author || "Counselor",
          studentVisible: false, // Security audit entries stay internal-only
        },
        ...nextTimeline,
      ].slice(0, 200);
    }

    return this.upsertProfile({
      studentId: profile.studentId,
      fullName: profile.fullName,
      email: profile.email,
      phone: profile.phone,
      extractedJson: profile.extractedJson,
      naDocTypes: profile.naDocTypes,
      applicationLogs: profile.applicationLogs,
      visaMilestones: profile.visaMilestones,
      timeline: nextTimeline,
      followUp: profile.followUp,
      portalPinHash: params.pinHash !== undefined ? params.pinHash : profile.portalPinHash,
      portalPinUpdatedAt:
        params.pinUpdatedAt !== undefined ? params.pinUpdatedAt : profile.portalPinUpdatedAt,
      portalLocked: params.locked !== undefined ? params.locked : profile.portalLocked,
      status: profile.status,
    });
  },

  async deleteApplicationLog(
    idOrStudentId: string,
    logId: string
  ): Promise<VaultProfileRecord | null> {
    const profile = await this.findProfile(idOrStudentId);
    if (!profile) return null;
    const nextLogs = (profile.applicationLogs || []).filter((l) => l.id !== logId);
    return this.upsertProfile({
      studentId: profile.studentId,
      fullName: profile.fullName,
      email: profile.email,
      phone: profile.phone,
      extractedJson: profile.extractedJson,
      naDocTypes: profile.naDocTypes,
      applicationLogs: nextLogs,
      visaMilestones: profile.visaMilestones,
      timeline: profile.timeline,
      followUp: profile.followUp,
      status: profile.status,
    });
  },

  async deleteDocument(docId: string): Promise<VaultDocRecord | null> {
    const existing = await this.findDocument(docId);
    if (!existing) return null;

    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      await (prisma as any).studentVaultDoc.deleteMany({ where: { id: existing.id } });
      await (prisma as any).studentVaultProfile
        .update({
          where: { id: existing.profileId },
          data: { updatedAt: new Date() },
        })
        .catch(() => {});
      deleteVaultFileFromDisk(existing.fileUrl);
      return existing;
    }

    const db = readFallbackVaultDb();
    for (const p of db.profiles) {
      const idx = p.documents.findIndex((d) => d.id === existing.id);
      if (idx !== -1) {
        p.documents.splice(idx, 1);
        p.updatedAt = new Date().toISOString();
        break;
      }
    }
    writeFallbackVaultDb(db);
    deleteVaultFileFromDisk(existing.fileUrl);
    return existing;
  },

  async listExtensionTokens(): Promise<Omit<ExtensionTokenRecord, "tokenHash">[]> {
    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      try {
        const rows = await (prisma as any).extensionApiToken.findMany({
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            label: true,
            counselorName: true,
            createdAt: true,
            lastUsedAt: true,
            isActive: true,
          },
        });
        return rows.map((r: any) => ({
          id: r.id,
          label: r.label,
          counselorName: r.counselorName,
          createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
          lastUsedAt:
            r.lastUsedAt instanceof Date ? r.lastUsedAt.toISOString() : r.lastUsedAt ?? null,
          isActive: Boolean(r.isActive),
        }));
      } catch (err) {
        console.warn("[VaultStore] Prisma listExtensionTokens fallback:", err);
      }
    }

    const db = readFallbackVaultDb();
    return [...db.tokens]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map(({ tokenHash: _hidden, ...safe }) => safe);
  },

  async createExtensionToken(params: {
    label: string;
    counselorName: string;
  }): Promise<{ token: string; record: Omit<ExtensionTokenRecord, "tokenHash"> }> {
    const { rawToken, tokenHash } = generateExtensionToken();
    const label = params.label.trim() || "Chrome Extension Token";
    const counselorName = params.counselorName.trim() || "Counselor";

    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      const created = await (prisma as any).extensionApiToken.create({
        data: { label, tokenHash, counselorName, isActive: true },
        select: {
          id: true,
          label: true,
          counselorName: true,
          createdAt: true,
          lastUsedAt: true,
          isActive: true,
        },
      });
      return {
        token: rawToken,
        record: {
          id: created.id,
          label: created.label,
          counselorName: created.counselorName,
          createdAt:
            created.createdAt instanceof Date
              ? created.createdAt.toISOString()
              : String(created.createdAt),
          lastUsedAt: null,
          isActive: true,
        },
      };
    }

    const db = readFallbackVaultDb();
    const now = new Date().toISOString();
    const record: ExtensionTokenRecord = {
      id: `tok_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
      label,
      tokenHash,
      counselorName,
      createdAt: now,
      lastUsedAt: null,
      isActive: true,
    };
    db.tokens.unshift(record);
    writeFallbackVaultDb(db);
    const { tokenHash: _hidden, ...safe } = record;
    return { token: rawToken, record: safe };
  },

  async verifyExtensionToken(
    rawToken: string
  ): Promise<Omit<ExtensionTokenRecord, "tokenHash"> | null> {
    if (!rawToken || rawToken.length < 16) return null;
    const providedHash = hashExtensionToken(rawToken);

    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      try {
        const activeTokens = await (prisma as any).extensionApiToken.findMany({
          where: { isActive: true },
        });
        const match = activeTokens.find((t: any) => verifyTokenHashSafe(providedHash, t.tokenHash));
        if (!match) return null;

        (prisma as any).extensionApiToken
          .update({ where: { id: match.id }, data: { lastUsedAt: new Date() } })
          .catch(() => {});

        return {
          id: match.id,
          label: match.label,
          counselorName: match.counselorName,
          createdAt:
            match.createdAt instanceof Date
              ? match.createdAt.toISOString()
              : String(match.createdAt),
          lastUsedAt: new Date().toISOString(),
          isActive: true,
        };
      } catch (err) {
        console.warn("[VaultStore] Prisma verifyExtensionToken fallback:", err);
      }
    }

    const db = readFallbackVaultDb();
    const match = db.tokens.find((t) => t.isActive && verifyTokenHashSafe(providedHash, t.tokenHash));
    if (!match) return null;
    match.lastUsedAt = new Date().toISOString();
    writeFallbackVaultDb(db);
    const { tokenHash: _hidden, ...safe } = match;
    return safe;
  },

  async revokeExtensionToken(id: string): Promise<boolean> {
    const cleanId = String(id || "").trim();
    if (!cleanId) return false;

    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      const updated = await (prisma as any).extensionApiToken.updateMany({
        where: { id: cleanId },
        data: { isActive: false },
      });
      return updated.count > 0;
    }

    const db = readFallbackVaultDb();
    const found = db.tokens.find((t) => t.id === cleanId);
    if (!found) return false;
    found.isActive = false;
    writeFallbackVaultDb(db);
    return true;
  },

  async listExtensionReleases(): Promise<ExtensionReleaseRecord[]> {
    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      try {
        const rows = await (prisma as any).extensionRelease.findMany({
          orderBy: { createdAt: "desc" },
        });
        return rows.map(mapPrismaRelease);
      } catch (err) {
        console.warn("[VaultStore] Prisma listExtensionReleases fallback:", err);
      }
    }

    const db = readFallbackVaultDb();
    return [...db.releases].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  },

  async getLatestExtensionRelease(): Promise<ExtensionReleaseRecord | null> {
    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      try {
        const row = await (prisma as any).extensionRelease.findFirst({
          where: { isLatest: true },
          orderBy: { createdAt: "desc" },
        });
        if (row) return mapPrismaRelease(row);
        const newest = await (prisma as any).extensionRelease.findFirst({
          orderBy: { createdAt: "desc" },
        });
        return newest ? mapPrismaRelease(newest) : null;
      } catch (err) {
        console.warn("[VaultStore] Prisma getLatestExtensionRelease fallback:", err);
      }
    }

    const db = readFallbackVaultDb();
    const flagged = db.releases.find((r) => r.isLatest);
    if (flagged) return flagged;
    if (db.releases.length === 0) return null;
    return [...db.releases].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    )[0];
  },

  async findExtensionRelease(id: string): Promise<ExtensionReleaseRecord | null> {
    const cleanId = String(id || "").trim();
    if (!cleanId) return null;

    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      try {
        const row = await (prisma as any).extensionRelease.findUnique({
          where: { id: cleanId },
        });
        return row ? mapPrismaRelease(row) : null;
      } catch (err) {
        console.warn("[VaultStore] Prisma findExtensionRelease fallback:", err);
      }
    }

    const db = readFallbackVaultDb();
    return db.releases.find((r) => r.id === cleanId) || null;
  },

  async publishExtensionRelease(params: {
    version: string;
    fileName: string;
    fileUrl: string;
    fileSizeBytes: number;
    changelog?: string | null;
    uploadedBy?: string | null;
  }): Promise<ExtensionReleaseRecord> {
    const cleanVersion = params.version.trim();

    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      const existingVersion = await (prisma as any).extensionRelease.findUnique({
        where: { version: cleanVersion },
      });
      if (existingVersion) {
        const err: any = new Error(`Version v${cleanVersion} already exists. Increment the version number.`);
        err.status = 409;
        err.code = "VERSION_EXISTS";
        throw err;
      }

      const created = await prisma.$transaction(async (tx: any) => {
        await tx.extensionRelease.updateMany({
          where: { isLatest: true },
          data: { isLatest: false },
        });
        return tx.extensionRelease.create({
          data: {
            version: cleanVersion,
            fileName: params.fileName,
            fileUrl: params.fileUrl,
            fileSizeBytes: params.fileSizeBytes,
            changelog: params.changelog?.trim() || null,
            isLatest: true,
            uploadedBy: params.uploadedBy || null,
          },
        });
      });

      return mapPrismaRelease(created);
    }

    const db = readFallbackVaultDb();
    if (db.releases.some((r) => r.version.toLowerCase() === cleanVersion.toLowerCase())) {
      const err: any = new Error(`Version v${cleanVersion} already exists. Increment the version number.`);
      err.status = 409;
      err.code = "VERSION_EXISTS";
      throw err;
    }

    for (const r of db.releases) {
      r.isLatest = false;
    }
    const created: ExtensionReleaseRecord = {
      id: `rel_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
      version: cleanVersion,
      fileName: params.fileName,
      fileUrl: params.fileUrl,
      fileSizeBytes: params.fileSizeBytes,
      changelog: params.changelog?.trim() || null,
      isLatest: true,
      uploadedBy: params.uploadedBy || null,
      createdAt: new Date().toISOString(),
    };
    db.releases.unshift(created);
    writeFallbackVaultDb(db);
    return created;
  },

  async setLatestExtensionRelease(id: string): Promise<ExtensionReleaseRecord | null> {
    const cleanId = String(id || "").trim();
    if (!cleanId) return null;

    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      const target = await (prisma as any).extensionRelease.findUnique({
        where: { id: cleanId },
      });
      if (!target) return null;

      const updated = await prisma.$transaction(async (tx: any) => {
        await tx.extensionRelease.updateMany({
          where: { isLatest: true },
          data: { isLatest: false },
        });
        return tx.extensionRelease.update({
          where: { id: cleanId },
          data: { isLatest: true },
        });
      });
      return mapPrismaRelease(updated);
    }

    const db = readFallbackVaultDb();
    const target = db.releases.find((r) => r.id === cleanId);
    if (!target) return null;
    for (const r of db.releases) {
      r.isLatest = r.id === cleanId;
    }
    writeFallbackVaultDb(db);
    return target;
  },

  async deleteExtensionRelease(id: string): Promise<ExtensionReleaseRecord | null> {
    const existing = await this.findExtensionRelease(id);
    if (!existing) return null;

    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      await prisma.$transaction(async (tx: any) => {
        await tx.extensionRelease.delete({ where: { id: existing.id } });
        if (existing.isLatest) {
          const newest = await tx.extensionRelease.findFirst({
            orderBy: { createdAt: "desc" },
          });
          if (newest) {
            await tx.extensionRelease.update({
              where: { id: newest.id },
              data: { isLatest: true },
            });
          }
        }
      });
      deleteExtensionReleaseFromDisk(existing.fileUrl);
      return existing;
    }

    const db = readFallbackVaultDb();
    const idx = db.releases.findIndex((r) => r.id === existing.id);
    if (idx !== -1) {
      db.releases.splice(idx, 1);
      if (existing.isLatest && db.releases.length > 0) {
        const sorted = [...db.releases].sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        sorted[0].isLatest = true;
      }
      writeFallbackVaultDb(db);
    }
    deleteExtensionReleaseFromDisk(existing.fileUrl);
    return existing;
  },
};
