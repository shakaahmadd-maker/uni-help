-- CreateTable (idempotent safe migration for Dokploy PostgreSQL)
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

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ExtensionRelease_version_key" ON "ExtensionRelease"("version");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ExtensionRelease_isLatest_idx" ON "ExtensionRelease"("isLatest");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ExtensionRelease_createdAt_idx" ON "ExtensionRelease"("createdAt");
