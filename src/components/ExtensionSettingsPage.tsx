import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileArchive,
  FileCheck2,
  FolderOpen,
  Globe,
  KeyRound,
  LogIn,
  PackageCheck,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  Trash2,
  Upload,
} from "lucide-react";
import { authApi } from "../api/auth";
import { getApiBase, getAuthToken } from "../api/client";
import {
  ExtensionApiTokenItem,
  ExtensionReleaseItem,
  VAULT_DOC_TYPES,
  VAULT_DOC_TYPE_META,
  vaultApi,
} from "../api/vault";

interface ExtensionSettingsPageProps {
  onNavigate: (path: string) => void;
}

const MAX_ZIP_BYTES = 25 * 1024 * 1024;
const BUILTIN_EXTENSION_VERSION = "2.1.0";

function getActiveApiBaseUrl(): string {
  const configured = getApiBase();
  if (configured) return configured;
  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin.replace(/\/$/, "");
  }
  return "https://api.unihelpconsultants.com";
}

function buildOneClickSyncCode(apiBaseUrl: string, token: string): string {
  const payload = JSON.stringify({ apiBaseUrl: apiBaseUrl.replace(/\/$/, ""), token });
  return `uhc_sync_${btoa(payload)}`;
}

const EXTENSION_ENDPOINTS = [
  {
    method: "GET",
    path: "/api/extension/students",
    purpose: "Lists student vault profiles with core readiness counts plus latestExtensionVersion.",
  },
  {
    method: "GET",
    path: "/api/extension/students/:id",
    purpose: "Returns the verified 48-field Europass/admissions profile, readiness, logs, and document sizes.",
  },
  {
    method: "GET",
    path: "/api/extension/documents/:docId/download",
    purpose: "Streams raw document file bytes with Content-Type for Chrome file input attachment.",
  },
  {
    method: "POST",
    path: "/api/extension/map-form",
    purpose: "Maps foreign & English form inputs, separates open-ended essays for review, and matches Vault files.",
  },
  {
    method: "POST",
    path: "/api/extension/answer-question",
    purpose: "Writes or rewrites (shorten, formal, research, regenerate) a tailored answer for any single textbox.",
  },
  {
    method: "POST",
    path: "/api/extension/students/:id/documents",
    purpose: "Uploads a missing PDF or generated SOP PDF directly from the Side Panel into the Student Vault.",
  },
  {
    method: "POST",
    path: "/api/extension/students/:id/applications",
    purpose: "Logs a submitted or in-progress university/visa application into the Student Vault history.",
  },
  {
    method: "POST",
    path: "/api/extension/draft-sop",
    purpose: "Drafts a tailored Motivation Letter / SOP when a portal SOP slot is flagged as missing.",
  },
  {
    method: "GET",
    path: "/api/extension/latest",
    purpose: "Returns the latest published Chrome extension version, changelog, and .zip download URL.",
  },
];

function formatDateTime(iso?: string | null): string {
  if (!iso) return "Never used";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function escapeCsvCell(value: string): string {
  const escaped = value.replace(/"/g, '""');
  return `"${escaped}"`;
}

function isAdminRole(role?: string | null): boolean {
  const upper = String(role || "").toUpperCase();
  return upper === "ADMIN" || upper === "SUPER_ADMIN" || upper === "SUPER ADMIN";
}

export default function ExtensionSettingsPage({ onNavigate }: ExtensionSettingsPageProps) {
  const [authChecked, setAuthChecked] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [counselorEmail, setCounselorEmail] = useState("");
  const [userRole, setUserRole] = useState("");

  // Counselor login state
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);

  // Tokens state
  const [tokens, setTokens] = useState<ExtensionApiTokenItem[]>([]);
  const [loadingTokens, setLoadingTokens] = useState(false);
  const [counselorName, setCounselorName] = useState("");
  const [tokenLabel, setTokenLabel] = useState("");
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);

  // Extension Releases state
  const [releases, setReleases] = useState<ExtensionReleaseItem[]>([]);
  const [loadingReleases, setLoadingReleases] = useState(false);
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [releaseVersion, setReleaseVersion] = useState("");
  const [releaseChangelog, setReleaseChangelog] = useState("");
  const [isDraggingZip, setIsDraggingZip] = useState(false);
  const [publishingRelease, setPublishingRelease] = useState(false);
  const [downloadingReleaseId, setDownloadingReleaseId] = useState<string | null>(null);
  const [settingLatestId, setSettingLatestId] = useState<string | null>(null);
  const [confirmDeleteReleaseId, setConfirmDeleteReleaseId] = useState<string | null>(null);
  const [deletingReleaseId, setDeletingReleaseId] = useState<string | null>(null);
  const zipInputRef = useRef<HTMLInputElement | null>(null);

  // One-time revealed token after generation
  const [newlyGeneratedToken, setNewlyGeneratedToken] = useState<{
    token: string;
    counselorName: string;
    label: string;
  } | null>(null);

  // Copy states
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Inline banners
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  const canManageReleases = isAdminRole(userRole);
  const latestRelease = releases.find((r) => r.isLatest) || releases[0] || null;
  const activeApiBaseUrl = getActiveApiBaseUrl();

  const copyToClipboard = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2200);
    } catch {
      setErrorMessage("Clipboard copy was blocked by the browser. Please select and copy manually.");
    }
  };

  const loadTokens = async () => {
    setLoadingTokens(true);
    try {
      const list = await vaultApi.listExtensionTokens();
      setTokens(list);
    } catch (err: any) {
      setErrorMessage(err?.message || "Could not load Chrome extension access tokens.");
    } finally {
      setLoadingTokens(false);
    }
  };

  const loadReleases = async () => {
    setLoadingReleases(true);
    try {
      const list = await vaultApi.listExtensionReleases();
      setReleases(list);
    } catch (err: any) {
      setErrorMessage(err?.message || "Could not load Chrome extension releases.");
    } finally {
      setLoadingReleases(false);
    }
  };

  useEffect(() => {
    let active = true;
    const token = getAuthToken();
    if (!token) {
      setAuthChecked(true);
      setIsAuthenticated(false);
      return;
    }

    authApi
      .getCurrentUser()
      .then((user) => {
        if (!active) return;
        if (user?.email) {
          setIsAuthenticated(true);
          setCounselorEmail(user.email);
          setUserRole(user.role || "ADMIN");
        } else {
          setIsAuthenticated(false);
        }
      })
      .catch(() => {
        if (active) setIsAuthenticated(false);
      })
      .finally(() => {
        if (active) setAuthChecked(true);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (isAuthenticated) {
      loadReleases();
      loadTokens();
    }
  }, [isAuthenticated]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError("");
    setLoggingIn(true);
    try {
      const res = await authApi.login(loginEmail.trim().toLowerCase(), loginPassword);
      setCounselorEmail(res.user.email);
      setUserRole(res.user.role || "ADMIN");
      setIsAuthenticated(true);
      setLoginEmail("");
      setLoginPassword("");
    } catch (err: any) {
      setLoginError(err?.message || "Invalid counselor email or password.");
    } finally {
      setLoggingIn(false);
    }
  };

  const handleSelectZipFile = (file: File | null) => {
    setErrorMessage("");
    if (!file) {
      setZipFile(null);
      return;
    }
    if (!file.name.toLowerCase().endsWith(".zip")) {
      setErrorMessage("Please select a valid .zip package for the Chrome extension.");
      return;
    }
    if (file.size > MAX_ZIP_BYTES) {
      setErrorMessage("Extension .zip file exceeds the 25 MB limit.");
      return;
    }
    setZipFile(file);

    // Auto-suggest version from filename like unihelp-autofill-v1.0.2.zip if version input is empty
    if (!releaseVersion.trim()) {
      const match = file.name.match(/v?(\d+\.\d+(?:\.\d+)?)/i);
      if (match?.[1]) {
        setReleaseVersion(match[1]);
      }
    }
  };

  const handlePublishRelease = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage("");
    setSuccessMessage("");

    if (!zipFile) {
      setErrorMessage("Drag and drop or select a Chrome extension .zip build before publishing.");
      return;
    }
    const cleanVersion = releaseVersion.trim().replace(/^v/i, "");
    if (!/^[0-9]+(\.[0-9]+){1,3}(-[a-zA-Z0-9.-]+)?$/.test(cleanVersion)) {
      setErrorMessage("Enter a valid version number such as 1.0.0 or 1.0.2.");
      return;
    }

    setPublishingRelease(true);
    try {
      const created = await vaultApi.publishExtensionRelease({
        file: zipFile,
        version: cleanVersion,
        changelog: releaseChangelog,
      });
      setReleases((prev) => [
        created,
        ...prev.map((r) => ({ ...r, isLatest: false })),
      ]);
      setZipFile(null);
      setReleaseVersion("");
      setReleaseChangelog("");
      if (zipInputRef.current) zipInputRef.current.value = "";
      setSuccessMessage(`Published UniHelp AutoFill AI v${created.version} as the latest release.`);
    } catch (err: any) {
      setErrorMessage(err?.message || "Failed to publish extension release.");
    } finally {
      setPublishingRelease(false);
    }
  };

  const handleDownloadRelease = async (rel: ExtensionReleaseItem) => {
    setErrorMessage("");
    setDownloadingReleaseId(rel.id);
    try {
      await vaultApi.downloadExtensionRelease(rel.id, rel.fileName);
    } catch (err: any) {
      setErrorMessage(err?.message || "Could not download extension .zip package.");
    } finally {
      setDownloadingReleaseId(null);
    }
  };

  const handleSetLatestRelease = async (rel: ExtensionReleaseItem) => {
    setErrorMessage("");
    setSuccessMessage("");
    setSettingLatestId(rel.id);
    try {
      await vaultApi.setLatestExtensionRelease(rel.id);
      setReleases((prev) => prev.map((r) => ({ ...r, isLatest: r.id === rel.id })));
      setSuccessMessage(`Active extension release switched to v${rel.version}.`);
    } catch (err: any) {
      setErrorMessage(err?.message || "Failed to update latest release.");
    } finally {
      setSettingLatestId(null);
    }
  };

  const handleDeleteRelease = async (rel: ExtensionReleaseItem) => {
    setErrorMessage("");
    setSuccessMessage("");
    setDeletingReleaseId(rel.id);
    try {
      await vaultApi.deleteExtensionRelease(rel.id);
      await loadReleases();
      setConfirmDeleteReleaseId(null);
      setSuccessMessage(`Removed release v${rel.version} (${rel.fileName}).`);
    } catch (err: any) {
      setErrorMessage(err?.message || "Failed to delete release.");
    } finally {
      setDeletingReleaseId(null);
    }
  };

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage("");
    setSuccessMessage("");

    const trimmedName = counselorName.trim();
    const trimmedLabel = tokenLabel.trim();
    if (!trimmedName || !trimmedLabel) {
      setErrorMessage("Please enter both the counselor name and a descriptive device/desk label.");
      return;
    }

    setCreating(true);
    try {
      const result = await vaultApi.createExtensionToken({
        counselorName: trimmedName,
        label: trimmedLabel,
      });
      setNewlyGeneratedToken({
        token: result.token,
        counselorName: result.record.counselorName,
        label: result.record.label,
      });
      setTokens((prev) => [result.record, ...prev]);
      setCounselorName("");
      setTokenLabel("");
      setSuccessMessage(`Bearer token issued for ${result.record.counselorName}. Copy it now before closing.`);
    } catch (err: any) {
      setErrorMessage(err?.message || "Failed to generate extension Bearer token.");
    } finally {
      setCreating(false);
    }
  };

  const handleRevokeToken = async (id: string) => {
    setErrorMessage("");
    setSuccessMessage("");
    setRevokingId(id);
    try {
      await vaultApi.revokeExtensionToken(id);
      setTokens((prev) => prev.map((t) => (t.id === id ? { ...t, isActive: false } : t)));
      setConfirmRevokeId(null);
      setSuccessMessage("Extension token revoked immediately. Any Chrome extension using it will receive HTTP 401.");
    } catch (err: any) {
      setErrorMessage(err?.message || "Failed to revoke token.");
    } finally {
      setRevokingId(null);
    }
  };

  const handleDownloadDocTypesCsv = () => {
    const header = ["docType", "Display Label", "Description", "Accepted Formats"].map(escapeCsvCell).join(",");
    const rows = VAULT_DOC_TYPES.map((code) => {
      const meta = VAULT_DOC_TYPE_META[code];
      return [code, meta.label, meta.description, meta.acceptedFormats].map(escapeCsvCell).join(",");
    });
    const csvContent = [header, ...rows].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "unihelp-supported-doctypes.csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleDownloadDocTypesJson = () => {
    const payload = {
      apiBaseUrl: activeApiBaseUrl,
      generatedAt: new Date().toISOString(),
      supportedDocTypes: VAULT_DOC_TYPES.map((code) => ({
        docType: code,
        ...VAULT_DOC_TYPE_META[code],
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "unihelp-supported-doctypes.json";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const activeTokenCount = tokens.filter((t) => t.isActive).length;

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-slate-50 pt-32 sm:pt-36 pb-16 px-4 flex items-center justify-center">
        <div className="bg-white border border-slate-200 rounded-xl px-6 py-5 shadow-sm flex items-center gap-3 text-sm text-slate-700">
          <RefreshCw className="h-4 w-4 text-[#1E3A8A] animate-spin" />
          <span>Verifying counselor session...</span>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-slate-50 pt-32 sm:pt-36 pb-16 px-4">
        <div className="max-w-md mx-auto bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <div className="bg-[#1E3A8A] px-6 py-5 text-white">
            <div className="flex items-center gap-2 text-[#EAB308] text-xs font-semibold uppercase tracking-wider">
              <KeyRound className="h-4 w-4" />
              <span>Counselor Access Required</span>
            </div>
            <h1 className="text-xl font-bold mt-1">Chrome Extension Settings</h1>
            <p className="text-blue-100 text-xs mt-1">
              Sign in with your Uni Help Consultants account to download the Chrome extension, publish releases, or manage API tokens.
            </p>
          </div>

          <form onSubmit={handleLogin} className="p-6 space-y-4">
            {loginError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-700 text-xs px-3.5 py-2.5 rounded-lg">
                {loginError}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Counselor Email
              </label>
              <input
                type="email"
                required
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="admin@unihelp.com"
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/25 focus:border-[#1E3A8A]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Password
              </label>
              <input
                type="password"
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Enter password"
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/25 focus:border-[#1E3A8A]"
              />
            </div>

            <button
              type="submit"
              disabled={loggingIn}
              className="w-full py-2.5 px-4 bg-[#1E3A8A] hover:bg-blue-900 text-white text-sm font-semibold rounded-lg transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <LogIn className="h-4 w-4 text-[#EAB308]" />
              <span>{loggingIn ? "Signing In..." : "Sign In to Extension Settings"}</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate("/admin")}
              className="w-full py-2 text-xs font-semibold text-slate-600 hover:text-[#1E3A8A] transition cursor-pointer"
            >
              Return to Admin Dashboard
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 pt-6 sm:pt-8 pb-16 px-4 sm:px-6 lg:px-8 text-slate-900">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Top Royal Blue Header Bar */}
        <div className="bg-[#1E3A8A] text-white rounded-xl p-6 shadow-sm">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#EAB308] uppercase tracking-wider">
                <KeyRound className="h-4 w-4" />
                <span>UniHelp AutoFill AI · Distribution &amp; Sync API</span>
              </div>
              <h1 className="text-2xl font-bold tracking-tight">
                Chrome Extension Releases &amp; Access Settings
              </h1>
              <p className="text-sm text-blue-100 max-w-2xl">
                Download or publish versioned UniHelp AutoFill AI `.zip` builds, issue counselor Bearer tokens, and copy your API connection settings.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => onNavigate("/")}
                className="px-3.5 py-2 bg-white/10 hover:bg-white/20 text-white text-xs font-semibold rounded-lg transition inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Globe className="h-3.5 w-3.5" />
                <span>Website Home</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate("/admin")}
                className="px-3.5 py-2 bg-white/10 hover:bg-white/20 text-white text-xs font-semibold rounded-lg transition inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Admin Console</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate("/admin/vault")}
                className="px-3.5 py-2 bg-[#EAB308] hover:bg-amber-400 text-slate-950 text-xs font-bold rounded-lg transition inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                <span>Open Student Vaults</span>
              </button>
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-white/15 flex flex-wrap items-center justify-between gap-4 text-xs text-blue-100">
            <div className="flex flex-wrap items-center gap-6 tabular-nums">
              <div>
                <span className="text-blue-200">Latest Extension: </span>
                <strong className="text-white">
                  {latestRelease ? `v${latestRelease.version}` : `v${BUILTIN_EXTENSION_VERSION} (Built-in)`}
                </strong>
              </div>
              <div>
                <span className="text-blue-200">Published Builds: </span>
                <strong className="text-white">{releases.length}</strong>
              </div>
              <div>
                <span className="text-blue-200">Active Tokens: </span>
                <strong className="text-white">{activeTokenCount}</strong>
              </div>
            </div>
            <div className="text-blue-200">
              Signed in as <strong className="text-white">{counselorEmail}</strong>
            </div>
          </div>
        </div>

        {/* Status Banners */}
        {errorMessage && (
          <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-sm flex items-start gap-2.5">
            <ShieldAlert className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        {successMessage && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-3 text-sm flex items-start gap-2.5">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>{successMessage}</span>
          </div>
        )}

        {/* ============================================================ */}
        {/* SECTION 1: CHROME EXTENSION DISTRIBUTION & VERSIONING        */}
        {/* ============================================================ */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 7 cols: Latest Release Card + Collapsible 3-Step Install Guide */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl shadow-sm p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <PackageCheck className="h-4 w-4 text-[#1E3A8A]" />
                  <span>Latest Release — UniHelp AutoFill AI</span>
                </h2>
                <p className="text-xs text-slate-600 mt-1">
                  Download the latest verified Chrome extension package for counselor workstations.
                </p>
              </div>
              {latestRelease && (
                <div className="text-right tabular-nums">
                  <span className="inline-block bg-[#1E3A8A] text-white font-mono text-xs font-bold px-2.5 py-1 rounded-md">
                    v{latestRelease.version}
                  </span>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {formatDateTime(latestRelease.createdAt)}
                  </div>
                </div>
              )}
            </div>

            {loadingReleases && releases.length === 0 ? (
              <div className="py-6 text-sm text-slate-500">Checking published releases...</div>
            ) : latestRelease ? (
              <div className="space-y-4">
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-semibold text-slate-800">
                      {latestRelease.fileName}
                    </span>
                    <span className="text-slate-500 tabular-nums">
                      {formatBytes(latestRelease.fileSizeBytes)}
                      {latestRelease.uploadedBy ? ` · Published by ${latestRelease.uploadedBy}` : ""}
                    </span>
                  </div>
                  <div className="pt-2 border-t border-slate-200/80">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                      Release Notes
                    </div>
                    <p className="text-sm text-slate-700 whitespace-pre-line">
                      {latestRelease.changelog || "No changelog notes provided for this build."}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={downloadingReleaseId === latestRelease.id}
                    onClick={() => handleDownloadRelease(latestRelease)}
                    className="px-5 py-2.5 bg-[#EAB308] hover:bg-amber-400 text-slate-950 text-sm font-bold rounded-lg transition inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <Download className="h-4 w-4" />
                    <span>
                      {downloadingReleaseId === latestRelease.id
                        ? "Preparing Download..."
                        : `Download Extension (.zip) — v${latestRelease.version}`}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowInstallGuide((prev) => !prev)}
                    className="px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200/80 text-slate-800 text-xs font-semibold rounded-lg transition inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>3-Step Install Instructions</span>
                    {showInstallGuide ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>
            ) : (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-5 space-y-4">
                <div className="flex items-start gap-3">
                  <div className="h-10 w-10 rounded-lg bg-[#1E3A8A] text-[#EAB308] flex items-center justify-center shrink-0">
                    <FileArchive className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-bold text-slate-900">
                        Built-In Counselor Extension Ready
                      </p>
                      <span className="inline-block bg-[#1E3A8A] text-white font-mono text-[11px] font-bold px-2 py-0.5 rounded">
                        v{BUILTIN_EXTENSION_VERSION}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-1">
                      Includes Gemini Essay Review Desk, Right-Click Ask Gemini, 10 MB Portal Upload Meter, Manual Slot Picker &amp; Direct Vault Upload, Draft SOP to PDF, Bavarian GPA Converter, Foreign-Language Portal Support, Multi-Frame/Shadow DOM scanning, and 1-Click Sync Code pairing.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <a
                    href="/downloads/unihelp-autofill-extension.zip"
                    download="unihelp-autofill-extension.zip"
                    className="px-5 py-2.5 bg-[#EAB308] hover:bg-amber-400 text-slate-950 text-sm font-bold rounded-lg transition inline-flex items-center gap-2"
                  >
                    <Download className="h-4 w-4" />
                    <span>Download Extension (.zip) — v{BUILTIN_EXTENSION_VERSION}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setShowInstallGuide((prev) => !prev)}
                    className="px-3.5 py-2.5 bg-white border border-slate-300 hover:border-[#1E3A8A] text-slate-700 text-xs font-semibold rounded-lg transition inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>3-Step Install Instructions</span>
                    {showInstallGuide ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* Collapsible 3-Step Install Instructions */}
            {showInstallGuide && (
              <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-4 space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#1E3A8A]">
                  How to Install or Update in Google Chrome
                </h3>
                <ol className="list-decimal list-inside space-y-1.5 text-xs text-slate-700">
                  <li>
                    Unzip the downloaded <code className="font-mono font-semibold">.zip</code> file to a permanent folder on your computer and open{" "}
                    <code className="font-mono font-semibold text-[#1E3A8A]">chrome://extensions</code> in Chrome.
                  </li>
                  <li>
                    Toggle on <strong>Developer mode</strong> in the top-right corner of the Extensions page.
                  </li>
                  <li>
                    Click <strong>Load unpacked</strong>, select the extracted extension folder, then open the Side Panel and paste your API Base URL and Bearer token.
                  </li>
                </ol>
              </div>
            )}
          </div>

          {/* Right 5 cols: Upload New Version Form (Admin only) */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl shadow-sm p-6 space-y-4">
            <div className="border-b border-slate-100 pb-4">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Upload className="h-4 w-4 text-[#1E3A8A]" />
                <span>Upload New Version</span>
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                Publish a new `.zip` build (max 25 MB). Previous releases are preserved in history for instant rollback.
              </p>
            </div>

            {!canManageReleases ? (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs text-slate-600">
                Publishing or deleting extension releases requires an <strong>Admin</strong> or{" "}
                <strong>Super Admin</strong> account. You can download the latest package on the left.
              </div>
            ) : (
              <form onSubmit={handlePublishRelease} className="space-y-4">
                {/* Drag-and-Drop .zip Zone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingZip(true);
                  }}
                  onDragLeave={() => setIsDraggingZip(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingZip(false);
                    const dropped = e.dataTransfer.files?.[0] || null;
                    handleSelectZipFile(dropped);
                  }}
                  onClick={() => zipInputRef.current?.click()}
                  className={`border-2 border-dashed rounded-lg p-5 text-center cursor-pointer transition ${
                    isDraggingZip
                      ? "border-[#1E3A8A] bg-blue-50"
                      : zipFile
                      ? "border-emerald-400 bg-emerald-50/50"
                      : "border-slate-300 hover:border-[#1E3A8A] bg-slate-50"
                  }`}
                >
                  <input
                    ref={zipInputRef}
                    type="file"
                    accept=".zip,application/zip,application/x-zip-compressed"
                    className="hidden"
                    onChange={(e) => handleSelectZipFile(e.target.files?.[0] || null)}
                  />
                  <FileArchive
                    className={`h-6 w-6 mx-auto mb-2 ${
                      zipFile ? "text-emerald-600" : "text-[#1E3A8A]"
                    }`}
                  />
                  {zipFile ? (
                    <div className="space-y-0.5">
                      <p className="text-xs font-bold text-slate-900 truncate">{zipFile.name}</p>
                      <p className="text-[11px] text-emerald-700 tabular-nums">
                        {formatBytes(zipFile.size)} · Ready to publish (click to replace)
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      <p className="text-xs font-semibold text-slate-800">
                        Drag &amp; drop Chrome extension <span className="font-mono">.zip</span> here
                      </p>
                      <p className="text-[11px] text-slate-500">
                        or click to browse · Max 25 MB
                      </p>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Version Number
                  </label>
                  <input
                    type="text"
                    required
                    value={releaseVersion}
                    onChange={(e) => setReleaseVersion(e.target.value)}
                    placeholder="e.g. 1.0.2"
                    className="w-full px-3.5 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/25 focus:border-[#1E3A8A]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Changelog / Release Notes
                  </label>
                  <textarea
                    rows={3}
                    value={releaseChangelog}
                    onChange={(e) => setReleaseChangelog(e.target.value)}
                    placeholder="e.g. Added red/amber missing document flags, university-specific SOP priority, and Draft SOP button."
                    className="w-full px-3.5 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/25 focus:border-[#1E3A8A]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={publishingRelease}
                  className="w-full py-2.5 px-4 bg-[#1E3A8A] hover:bg-blue-900 text-white text-sm font-bold rounded-lg transition inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <Upload className="h-4 w-4 text-[#EAB308]" />
                  <span>{publishingRelease ? "Publishing Update..." : "Publish Update"}</span>
                </button>
              </form>
            )}
          </div>
        </div>

        {/* Release History Table */}
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">Extension Release History</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Download previous builds, roll back with <strong>Set as Latest</strong>, or remove obsolete archives.
              </p>
            </div>
            <button
              type="button"
              onClick={loadReleases}
              disabled={loadingReleases}
              className="px-3 py-1.5 text-xs font-semibold text-slate-700 hover:text-[#1E3A8A] bg-slate-100 hover:bg-slate-200/70 rounded-lg transition inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingReleases ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          </div>

          {releases.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No release history yet. Upload your first `.zip` package above.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <th className="px-6 py-3">Version</th>
                    <th className="px-6 py-3">Package</th>
                    <th className="px-6 py-3">Size</th>
                    <th className="px-6 py-3">Published</th>
                    <th className="px-6 py-3">Changelog</th>
                    <th className="px-6 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {releases.map((rel) => (
                    <tr key={rel.id} className="hover:bg-slate-50/70">
                      <td className="px-6 py-3.5 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-[#1E3A8A]">v{rel.version}</span>
                          {rel.isLatest && (
                            <span className="text-[11px] font-bold text-emerald-700">Latest</span>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-3.5 font-mono text-xs text-slate-700">
                        {rel.fileName}
                      </td>
                      <td className="px-6 py-3.5 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {formatBytes(rel.fileSizeBytes)}
                      </td>
                      <td className="px-6 py-3.5 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {formatDateTime(rel.createdAt)}
                      </td>
                      <td className="px-6 py-3.5 text-xs text-slate-600 max-w-xs truncate">
                        {rel.changelog || "—"}
                      </td>
                      <td className="px-6 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            disabled={downloadingReleaseId === rel.id}
                            onClick={() => handleDownloadRelease(rel)}
                            className="px-2.5 py-1.5 text-xs font-semibold text-[#1E3A8A] hover:bg-blue-50 border border-blue-200 rounded-lg transition inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Download</span>
                          </button>

                          {canManageReleases && !rel.isLatest && (
                            <button
                              type="button"
                              disabled={settingLatestId === rel.id}
                              onClick={() => handleSetLatestRelease(rel)}
                              className="px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-50 border border-amber-300 rounded-lg transition inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                              title="Rollback or promote this version as Latest"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>{settingLatestId === rel.id ? "Updating..." : "Set as Latest"}</span>
                            </button>
                          )}

                          {canManageReleases &&
                            (confirmDeleteReleaseId === rel.id ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={deletingReleaseId === rel.id}
                                  onClick={() => handleDeleteRelease(rel)}
                                  className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded transition cursor-pointer disabled:opacity-60"
                                >
                                  {deletingReleaseId === rel.id ? "Deleting..." : "Confirm"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteReleaseId(null)}
                                  className="px-2 py-1 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteReleaseId(rel.id)}
                                className="px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 border border-rose-200 rounded-lg transition inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>Delete</span>
                              </button>
                            ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* ============================================================ */}
        {/* SECTION 2: ONE-TIME TOKEN REVEAL + API CONNECTION & TOKENS   */}
        {/* ============================================================ */}
        {newlyGeneratedToken && (
          <div className="bg-amber-50 border border-[#EAB308] rounded-xl p-5 shadow-sm space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  New Bearer Token Issued — Copy Now (Shown Once)
                </h2>
                <p className="text-xs text-slate-700 mt-0.5">
                  Counselor: <strong>{newlyGeneratedToken.counselorName}</strong> · Label:{" "}
                  <strong>{newlyGeneratedToken.label}</strong>. Only the SHA-256 hash is stored in the database.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNewlyGeneratedToken(null)}
                className="text-xs font-semibold text-slate-600 hover:text-slate-900 self-start sm:self-center cursor-pointer"
              >
                Dismiss
              </button>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <code className="flex-1 bg-white border border-amber-300 rounded-lg px-3.5 py-2.5 text-xs font-mono text-slate-900 break-all select-all">
                {newlyGeneratedToken.token}
              </code>
              <button
                type="button"
                onClick={() =>
                  copyToClipboard(
                    buildOneClickSyncCode(activeApiBaseUrl, newlyGeneratedToken.token),
                    "new-sync-code"
                  )
                }
                className="px-4 py-2.5 bg-[#EAB308] hover:bg-amber-400 text-slate-950 text-xs font-bold rounded-lg transition inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
              >
                {copiedKey === "new-sync-code" ? (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    <span>Sync Code Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy 1-Click Sync Code</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => copyToClipboard(newlyGeneratedToken.token, "new-token")}
                className="px-4 py-2.5 bg-[#1E3A8A] hover:bg-blue-900 text-white text-xs font-semibold rounded-lg transition inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
              >
                {copiedKey === "new-token" ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#EAB308]" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy Token Only</span>
                  </>
                )}
              </button>
            </div>
            <p className="text-[11px] text-amber-900">
              <strong>Fastest setup:</strong> Click <strong>Copy 1-Click Sync Code</strong> and paste it into the <strong>Connect</strong> tab of the Chrome Extension to configure both your API Base URL (<code className="font-mono">{activeApiBaseUrl}</code>) and Bearer token automatically.
            </p>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 7 cols: API Base URL & Protected Endpoints */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl shadow-sm p-6 space-y-5">
            <div className="border-b border-slate-100 pb-4">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Globe className="h-4 w-4 text-[#1E3A8A]" />
                <span>Extension API Connection</span>
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                Auto-detected live API Base URL for this environment. Paste a 1-Click Sync Code or enter the URL and Bearer token in the Chrome Extension Connect tab.
              </p>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500">
                Active API Base URL
              </label>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <code className="flex-1 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm font-mono font-semibold text-[#1E3A8A] select-all break-all">
                  {activeApiBaseUrl}
                </code>
                <button
                  type="button"
                  onClick={() => copyToClipboard(activeApiBaseUrl, "api-base-url")}
                  className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {copiedKey === "api-base-url" ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[#EAB308]" />
                      <span>Copied URL</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy Base URL</span>
                    </>
                  )}
                </button>
              </div>
              <p className="text-xs text-slate-500">
                All <code className="font-mono text-slate-700">/api/extension/*</code> routes allow{" "}
                <code className="font-mono text-slate-700">chrome-extension://*</code> origins and require{" "}
                <code className="font-mono text-slate-700">Authorization: Bearer &lt;token&gt;</code>. On production, API requests route to{" "}
                <code className="font-mono text-slate-700">https://api.unihelpconsultants.com</code>.
              </p>
            </div>

            <div className="space-y-2.5 pt-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Protected Sync Endpoints
              </h3>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                {EXTENSION_ENDPOINTS.map((ep) => (
                  <div key={ep.path} className="p-3 bg-white flex flex-col sm:flex-row sm:items-baseline gap-1.5 sm:gap-3">
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`text-[11px] font-mono font-bold w-11 ${
                          ep.method === "POST" ? "text-amber-700" : "text-[#1E3A8A]"
                        }`}
                      >
                        {ep.method}
                      </span>
                      <code className="text-xs font-mono font-semibold text-slate-900">
                        {ep.path}
                      </code>
                    </div>
                    <p className="text-xs text-slate-600">{ep.purpose}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right 5 cols: Generate Bearer Token Form */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl shadow-sm p-6 space-y-5">
            <div className="border-b border-slate-100 pb-4">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Shield className="h-4 w-4 text-[#1E3A8A]" />
                <span>Generate Counselor Token</span>
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                Create an individual token per counselor workstation so access can be audited or revoked independently.
              </p>
            </div>

            <form onSubmit={handleCreateToken} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Counselor Full Name
                </label>
                <input
                  type="text"
                  required
                  value={counselorName}
                  onChange={(e) => setCounselorName(e.target.value)}
                  placeholder="e.g. Maheen Javid"
                  className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/25 focus:border-[#1E3A8A]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Token Label / Workstation
                </label>
                <input
                  type="text"
                  required
                  value={tokenLabel}
                  onChange={(e) => setTokenLabel(e.target.value)}
                  placeholder="e.g. Lahore Desk Chrome Extension"
                  className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/25 focus:border-[#1E3A8A]"
                />
              </div>

              <button
                type="submit"
                disabled={creating}
                className="w-full py-2.5 px-4 bg-[#EAB308] hover:bg-amber-400 text-slate-950 text-sm font-bold rounded-lg transition inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <Plus className="h-4 w-4" />
                <span>{creating ? "Generating Token..." : "Generate Bearer Token"}</span>
              </button>
            </form>
          </div>
        </div>

        {/* Issued Tokens Registry */}
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">Issued Extension Tokens</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Track token activity and immediately revoke lost or reassigned Chrome extension sessions.
              </p>
            </div>
            <button
              type="button"
              onClick={loadTokens}
              disabled={loadingTokens}
              className="px-3 py-1.5 text-xs font-semibold text-slate-700 hover:text-[#1E3A8A] bg-slate-100 hover:bg-slate-200/70 rounded-lg transition inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingTokens ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          </div>

          {loadingTokens && tokens.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">Loading extension tokens...</div>
          ) : tokens.length === 0 ? (
            <div className="p-8 text-center space-y-1">
              <p className="text-sm font-semibold text-slate-700">No extension tokens issued yet</p>
              <p className="text-xs text-slate-500">
                Use the form above to issue a Bearer token for a counselor workstation.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <th className="px-6 py-3">Counselor</th>
                    <th className="px-6 py-3">Label</th>
                    <th className="px-6 py-3">Status</th>
                    <th className="px-6 py-3">Issued</th>
                    <th className="px-6 py-3">Last Used</th>
                    <th className="px-6 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tokens.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <td className="px-6 py-3.5 font-semibold text-slate-900">
                        {item.counselorName}
                      </td>
                      <td className="px-6 py-3.5 text-slate-700">{item.label}</td>
                      <td className="px-6 py-3.5 text-xs font-semibold">
                        {item.isActive ? (
                          <span className="text-emerald-700">Active</span>
                        ) : (
                          <span className="text-slate-400">Revoked</span>
                        )}
                      </td>
                      <td className="px-6 py-3.5 text-xs text-slate-600 tabular-nums">
                        {formatDateTime(item.createdAt)}
                      </td>
                      <td className="px-6 py-3.5 text-xs text-slate-600 tabular-nums">
                        {formatDateTime(item.lastUsedAt)}
                      </td>
                      <td className="px-6 py-3.5 text-right whitespace-nowrap">
                        {item.isActive ? (
                          confirmRevokeId === item.id ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                disabled={revokingId === item.id}
                                onClick={() => handleRevokeToken(item.id)}
                                className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded transition cursor-pointer disabled:opacity-60"
                              >
                                {revokingId === item.id ? "Revoking..." : "Confirm Revoke"}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRevokeId(null)}
                                className="px-2 py-1 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRevokeId(item.id)}
                              className="px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 border border-rose-200 rounded-lg transition inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Revoke</span>
                            </button>
                          )
                        ) : (
                          <span className="text-xs text-slate-400">Disabled</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Supported docType Tags & Downloadable Checklist */}
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <FileCheck2 className="h-4 w-4 text-[#1E3A8A]" />
                <span>Supported Document Tags (docType Checklist)</span>
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Standardized document codes shared across Counselor Vault, Student Self-Upload (/my-documents), and Chrome Extension file slot mapping.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadDocTypesCsv}
                className="px-3.5 py-2 bg-[#1E3A8A] hover:bg-blue-900 text-white text-xs font-semibold rounded-lg transition inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5 text-[#EAB308]" />
                <span>Download CSV Checklist</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadDocTypesJson}
                className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg transition inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download JSON</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <th className="px-6 py-3">docType Tag</th>
                  <th className="px-6 py-3">Document Name</th>
                  <th className="px-6 py-3">Expected Contents</th>
                  <th className="px-6 py-3">Accepted Formats</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {VAULT_DOC_TYPES.map((code) => {
                  const meta = VAULT_DOC_TYPE_META[code];
                  return (
                    <tr key={code} className="hover:bg-slate-50/70">
                      <td className="px-6 py-3 font-mono text-xs font-bold text-[#1E3A8A]">
                        {code}
                      </td>
                      <td className="px-6 py-3 font-semibold text-slate-900">{meta.label}</td>
                      <td className="px-6 py-3 text-xs text-slate-600">{meta.description}</td>
                      <td className="px-6 py-3 text-xs font-mono text-slate-500">
                        {meta.acceptedFormats}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
