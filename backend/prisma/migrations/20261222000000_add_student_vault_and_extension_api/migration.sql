-- Migration: 20261222000000_add_student_vault_and_extension_api
-- Safe, idempotent migration to add StudentVaultProfile, StudentVaultDoc, and ExtensionApiToken tables.
-- Preserves all existing tables and records.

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

CREATE TABLE IF NOT EXISTS "StudentVaultDoc" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "fileUrl" TEXT NOT NULL,
    "uploadedBy" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudentVaultDoc_pkey" PRIMARY KEY ("id")
);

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

-- Unique constraints & Indexes
CREATE UNIQUE INDEX IF NOT EXISTS "StudentVaultProfile_studentId_key" ON "StudentVaultProfile"("studentId");
CREATE INDEX IF NOT EXISTS "StudentVaultProfile_studentId_idx" ON "StudentVaultProfile"("studentId");
CREATE INDEX IF NOT EXISTS "StudentVaultProfile_email_idx" ON "StudentVaultProfile"("email");
CREATE INDEX IF NOT EXISTS "StudentVaultProfile_status_idx" ON "StudentVaultProfile"("status");
CREATE INDEX IF NOT EXISTS "StudentVaultProfile_updatedAt_idx" ON "StudentVaultProfile"("updatedAt");

CREATE INDEX IF NOT EXISTS "StudentVaultDoc_profileId_idx" ON "StudentVaultDoc"("profileId");
CREATE INDEX IF NOT EXISTS "StudentVaultDoc_docType_idx" ON "StudentVaultDoc"("docType");
CREATE INDEX IF NOT EXISTS "StudentVaultDoc_uploadedAt_idx" ON "StudentVaultDoc"("uploadedAt");

CREATE UNIQUE INDEX IF NOT EXISTS "ExtensionApiToken_tokenHash_key" ON "ExtensionApiToken"("tokenHash");
CREATE INDEX IF NOT EXISTS "ExtensionApiToken_isActive_idx" ON "ExtensionApiToken"("isActive");
CREATE INDEX IF NOT EXISTS "ExtensionApiToken_createdAt_idx" ON "ExtensionApiToken"("createdAt");

-- Foreign Keys (idempotent guards)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'StudentVaultProfile_userId_fkey'
    ) THEN
        ALTER TABLE "StudentVaultProfile"
            ADD CONSTRAINT "StudentVaultProfile_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "User"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'StudentVaultDoc_profileId_fkey'
    ) THEN
        ALTER TABLE "StudentVaultDoc"
            ADD CONSTRAINT "StudentVaultDoc_profileId_fkey"
            FOREIGN KEY ("profileId") REFERENCES "StudentVaultProfile"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
