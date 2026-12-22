import crypto from "crypto";
import { prisma, getIsDatabaseConfigured } from "../db.js";
import {
  ExtractedStudentProfile,
  VaultDocRecord,
  VaultDocType,
  VaultProfileRecord,
  ExtensionTokenRecord,
  ExtensionReleaseRecord,
  normalizeExtractedJson,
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

function mapPrismaProfile(row: any): VaultProfileRecord {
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
    status: row.status === "verified" ? "verified" : "draft",
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
    documents: Array.isArray(row.documents)
      ? row.documents.map((d: any) => ({
          id: d.id,
          profileId: d.profileId,
          docType: d.docType,
          fileName: d.fileName,
          mimeType: d.mimeType,
          fileUrl: d.fileUrl,
          uploadedBy: d.uploadedBy,
          uploadedAt:
            d.uploadedAt instanceof Date ? d.uploadedAt.toISOString() : String(d.uploadedAt),
        }))
      : [],
  };
}

export const vaultStore = {
  async listProfiles(): Promise<Array<VaultProfileRecord & { docCount: number }>> {
    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      try {
        const rows = await (prisma as any).studentVaultProfile.findMany({
          include: { documents: { orderBy: { uploadedAt: "desc" } } },
          orderBy: { updatedAt: "desc" },
        });
        return rows.map((r: any) => {
          const mapped = mapPrismaProfile(r);
          return { ...mapped, docCount: mapped.documents.length };
        });
      } catch (err) {
        console.warn("[VaultStore] Prisma listProfiles fallback:", err);
      }
    }

    const db = readFallbackVaultDb();
    return [...db.profiles]
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .map((p) => ({ ...p, docCount: p.documents.length }));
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
    return db.profiles.find((p) => p.id === key || p.studentId === key) || null;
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
    return db.profiles.find((p) => (p.email || "").toLowerCase().trim() === clean) || null;
  },

  async upsertProfile(params: {
    studentId: string;
    fullName: string;
    email?: string | null;
    phone?: string | null;
    extractedJson?: Partial<ExtractedStudentProfile>;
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
      try {
        const existing = await (prisma as any).studentVaultProfile.findFirst({
          where: { OR: [{ id: cleanStudentId }, { studentId: cleanStudentId }] },
        });
        const mergedExtracted = normalizeExtractedJson(
          {
            ...(existing?.extractedJson && typeof existing.extractedJson === "object"
              ? existing.extractedJson
              : {}),
            ...(params.extractedJson || {}),
          },
          { fullName: cleanName, email: cleanEmail, phone: cleanPhone }
        );

        const row = existing
          ? await (prisma as any).studentVaultProfile.update({
              where: { id: existing.id },
              data: {
                fullName: cleanName,
                ...(cleanEmail !== undefined && { email: cleanEmail }),
                ...(cleanPhone !== undefined && { phone: cleanPhone }),
                extractedJson: mergedExtracted as any,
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
                extractedJson: mergedExtracted as any,
                status,
              },
              include: { documents: { orderBy: { uploadedAt: "desc" } } },
            });
        return mapPrismaProfile(row);
      } catch (err) {
        console.warn("[VaultStore] Prisma upsertProfile fallback:", err);
      }
    }

    const db = readFallbackVaultDb();
    const now = new Date().toISOString();
    const idx = db.profiles.findIndex(
      (p) => p.id === cleanStudentId || p.studentId === cleanStudentId
    );
    if (idx !== -1) {
      const current = db.profiles[idx];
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
        status: params.status ? status : current.status,
        updatedAt: now,
      };
      db.profiles[idx] = updated;
      writeFallbackVaultDb(db);
      return updated;
    }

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
      status,
      updatedAt: now,
      documents: [],
    };
    db.profiles.unshift(created);
    writeFallbackVaultDb(db);
    return created;
  },

  async addDocument(params: {
    profileId: string;
    docType: VaultDocType;
    fileName: string;
    mimeType: string;
    fileUrl: string;
    uploadedBy: "student" | "counselor";
  }): Promise<VaultDocRecord> {
    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      try {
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
        console.warn("[VaultStore] Prisma addDocument fallback:", err);
      }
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
      uploadedBy: params.uploadedBy,
      uploadedAt: now,
    };
    profile.documents.unshift(doc);
    profile.updatedAt = now;
    writeFallbackVaultDb(db);
    return doc;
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

  async deleteDocument(docId: string): Promise<VaultDocRecord | null> {
    const existing = await this.findDocument(docId);
    if (!existing) return null;

    if (getIsDatabaseConfigured()) {
      await ensureVaultTables();
      try {
        await (prisma as any).studentVaultDoc.delete({ where: { id: existing.id } });
        deleteVaultFileFromDisk(existing.fileUrl);
        return existing;
      } catch (err) {
        console.warn("[VaultStore] Prisma deleteDocument fallback:", err);
      }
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
      try {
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
      } catch (err) {
        console.warn("[VaultStore] Prisma createExtensionToken fallback:", err);
      }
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
      try {
        const updated = await (prisma as any).extensionApiToken.updateMany({
          where: { id: cleanId },
          data: { isActive: false },
        });
        return updated.count > 0;
      } catch (err) {
        console.warn("[VaultStore] Prisma revokeExtensionToken fallback:", err);
      }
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
