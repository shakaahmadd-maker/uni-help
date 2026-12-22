import React, { useState, useEffect } from "react";
import { 
  X, Shield, Lock, Search, Filter, CheckCircle2, AlertCircle, Clock, 
  Trash2, Eye, MessageSquare, Database, LogIn, LogOut, Check, ChevronDown, 
  AlertTriangle, RefreshCw, Plus, Award, Star, Upload, Image, Edit, FileText,
  FolderOpen, KeyRound, Download, Puzzle
} from "lucide-react";
import { authApi } from "../api/auth";
import { submissionsApi } from "../api/submissions";
import { storiesApi } from "../api/stories";
import { healthApi } from "../api/health";
import { getAuthToken, setAuthToken } from "../api/client";
import { SuccessStory, DEFAULT_MOCK_STORIES } from "./SuccessStoriesSection";

interface Submission {
  id: string;
  name: string;
  email: string;
  phone: string;
  city: string;
  service: string;
  message: string;
  status: "NEW" | "CONTACTED" | "RESOLVED" | "DELETED";
  notes?: string;
  createdAt: string;
  updatedAt?: string;
  source?: "database" | "local";
}

interface AdminPanelProps {
  isOpen: boolean;
  onClose: () => void;
  isFullPage?: boolean;
  onNavigate?: (path: string) => void;
}

export default function AdminPanel({ isOpen, onClose, isFullPage = false, onNavigate }: AdminPanelProps) {
  const [isAdminLoggedIn, setIsAdminLoggedIn] = useState(false);
  const [isSandboxMode, setIsSandboxMode] = useState(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("unihelp_is_sandbox_mode") === "true";
    }
    return false;
  });
  const [currentUserEmail, setCurrentUserEmail] = useState<string | null>(null);

  useEffect(() => {
    localStorage.setItem("unihelp_is_sandbox_mode", isSandboxMode ? "true" : "false");
    window.dispatchEvent(new Event("unihelp_is_sandbox_mode_changed"));
  }, [isSandboxMode]);
  
  // Data States
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(false);
  const [dbStatus, setDbStatus] = useState<"ACTIVE" | "OFFLINE" | "UNCONFIGURED">("ACTIVE");
  const [errorLogs, setErrorLogs] = useState<string | null>(null);

  // Filter States
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [cityFilter, setCityFilter] = useState<string>("ALL");
  const [serviceFilter, setServiceFilter] = useState<string>("ALL");

  // Selected Submission detail inspect
  const [selectedInquiry, setSelectedInquiry] = useState<Submission | null>(null);
  const [adminNotesText, setAdminNotesText] = useState("");
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  // Success Stories Management State
  const [activeTab, setActiveTab] = useState<"submissions" | "stories" | "credentials">("submissions");
  const [activeStories, setActiveStories] = useState<SuccessStory[]>(() => {
    let localStories: SuccessStory[] = [];
    if (typeof window !== "undefined") {
      const stored = localStorage.getItem("global_passages_v3_stories");
      if (stored) {
        try {
          localStories = JSON.parse(stored) as SuccessStory[];
        } catch (e) {
          localStories = [...DEFAULT_MOCK_STORIES];
        }
      } else {
        localStories = [...DEFAULT_MOCK_STORIES];
      }
    } else {
      localStories = [...DEFAULT_MOCK_STORIES];
    }
    
    localStories.sort((a, b) => {
      const aId = a?.id || "";
      const bId = b?.id || "";
      const aIsCustom = typeof aId === "string" && aId.startsWith("story-");
      const bIsCustom = typeof bId === "string" && bId.startsWith("story-");
      
      if (aIsCustom && bIsCustom) {
        const aTime = parseInt(aId.replace("story-", ""), 10) || 0;
        const bTime = parseInt(bId.replace("story-", ""), 10) || 0;
        return bTime - aTime;
      }
      if (aIsCustom) return -1;
      if (bIsCustom) return 1;
      
      return a.id.localeCompare(b.id);
    });
    return localStories;
  });
  
  // Custom admin credentials store states
  interface AdminCredential {
    id?: string;
    email: string;
    name?: string;
    createdAt: string;
    role: string;
    isActive?: boolean;
  }

  const ADMIN_ROLE_OPTIONS = [
    { value: "SUPER_ADMIN", label: "Super Admin (Full Control)" },
    { value: "ADMIN", label: "Admin (Manage Team & Content)" },
    { value: "ADMISSIONS_COACH", label: "Admissions Coach" },
    { value: "VISA_SPECIALIST", label: "Visa Compliance Officer" },
    { value: "OPERATIONS_LEAD", label: "Branch Operations Director" },
    { value: "COUNSELOR", label: "Senior Education Advisor" },
  ] as const;

  const formatAdminRoleLabel = (role: string) => {
    const found = ADMIN_ROLE_OPTIONS.find((opt) => opt.value === role);
    if (found) return found.label.split(" (")[0];
    return role.replace(/_/g, " ");
  };

  const [adminCredentials, setAdminCredentials] = useState<AdminCredential[]>([]);
  const [credentialsLoading, setCredentialsLoading] = useState(false);
  const [credentialsSaving, setCredentialsSaving] = useState(false);
  const [credentialsError, setCredentialsError] = useState<string | null>(null);
  const [loginTab, setLoginTab] = useState<"credentials" | "google">("credentials");
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState("");

  const [newAdminName, setNewAdminName] = useState("");
  const [newAdminEmail, setNewAdminEmail] = useState("");
  const [newAdminPassword, setNewAdminPassword] = useState("");
  const [newAdminRole, setNewAdminRole] = useState("ADMIN");

  const [editingCredId, setEditingCredId] = useState<string | null>(null);
  const [editingCredPassword, setEditingCredPassword] = useState("");

  // Inline feedback banner & confirmation dialog (never use blocked window.alert / window.confirm)
  const [statusBanner, setStatusBanner] = useState<{
    type: "success" | "error" | "info";
    text: string;
  } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => Promise<void> | void;
  } | null>(null);

  const showBanner = (type: "success" | "error" | "info", text: string) => {
    setStatusBanner({ type, text });
  };

  const isAuthFailureError = (err: any) => {
    const code = String(err?.code || "").toUpperCase();
    const msg = String(err?.message || "").toLowerCase();
    return (
      code === "UNAUTHORIZED" ||
      code === "INVALID_TOKEN" ||
      code === "HTTP_401" ||
      msg.includes("expired") ||
      msg.includes("authorization token") ||
      msg.includes("invalid or expired")
    );
  };

  const handleSessionExpired = () => {
    setAuthToken(null);
    setIsAdminLoggedIn(false);
    setLoginError("Your administrator session expired. Please sign in again to save changes.");
    showBanner("error", "Session expired. Please sign in again.");
  };

  // Load Admin Credentials directly from live PostgreSQL backend API
  const loadCredentials = async () => {
    const token = getAuthToken();
    if (!token || isSandboxMode) {
      setAdminCredentials([]);
      return;
    }

    setCredentialsLoading(true);
    setCredentialsError(null);
    try {
      const liveUsers = await authApi.getAdminCredentials();
      if (Array.isArray(liveUsers)) {
        const mapped: AdminCredential[] = liveUsers.map((u: any) => ({
          id: u.id,
          email: u.email,
          name: u.name || "",
          role: u.role || "ADMIN",
          isActive: u.isActive !== undefined ? Boolean(u.isActive) : true,
          createdAt: u.createdAt || new Date().toISOString(),
        }));
        setAdminCredentials(mapped);
        // Cache safe metadata only (never passwords)
        try {
          localStorage.setItem("unihelp_admin_credentials", JSON.stringify(mapped));
        } catch (_e) {}
      }
    } catch (err: any) {
      console.error("Failed to fetch admin accounts from backend:", err);
      if (isAuthFailureError(err)) {
        handleSessionExpired();
      } else {
        setCredentialsError(
          err?.message || "Could not load staff accounts from PostgreSQL. Ensure you are signed in as an Admin or Super Admin."
        );
      }
    } finally {
      setCredentialsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && isAdminLoggedIn) {
      loadCredentials();
    }
  }, [isOpen, isAdminLoggedIn, currentUserEmail]);

  const handleAddCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    const emailLower = newAdminEmail.trim().toLowerCase();
    const passwordClean = newAdminPassword.trim();

    if (!emailLower || !passwordClean) {
      showBanner("error", "Please fill in both email and password.");
      return;
    }

    if (passwordClean.length < 6) {
      showBanner("error", "Password must be at least 6 characters long.");
      return;
    }

    if (!getAuthToken()) {
      handleSessionExpired();
      return;
    }

    setCredentialsSaving(true);
    setCredentialsError(null);
    try {
      const created = await authApi.createAdminCredential({
        email: emailLower,
        password: passwordClean,
        name: newAdminName.trim() || emailLower.split("@")[0],
        role: newAdminRole,
      });

      setNewAdminName("");
      setNewAdminEmail("");
      setNewAdminPassword("");
      setNewAdminRole("ADMIN");

      showBanner(
        "success",
        `Admin account saved to PostgreSQL for ${created?.email || emailLower} (${formatAdminRoleLabel(created?.role || newAdminRole)}).`
      );
      await loadCredentials();
    } catch (err: any) {
      console.error("Backend API admin creation failed:", err);
      if (isAuthFailureError(err)) {
        handleSessionExpired();
      } else {
        const msg = err?.message || "Failed to create admin account in PostgreSQL.";
        setCredentialsError(msg);
        showBanner("error", msg);
      }
    } finally {
      setCredentialsSaving(false);
    }
  };

  const handleDeleteCredential = (cred: AdminCredential) => {
    if (cred.email.toLowerCase() === "admin@unihelp.com") {
      showBanner("error", "The default master admin account 'admin@unihelp.com' cannot be deleted.");
      return;
    }

    if (currentUserEmail?.toLowerCase() === cred.email.toLowerCase()) {
      showBanner("error", "You cannot delete the admin account you are currently logged in with.");
      return;
    }

    setPendingConfirm({
      title: "Delete Staff Account",
      message: `Permanently delete admin access for '${cred.email}' from PostgreSQL?`,
      confirmLabel: "Delete Account",
      onConfirm: async () => {
        setPendingConfirm(null);
        setCredentialsError(null);
        try {
          const targetId = cred.id || cred.email.toLowerCase();
          await authApi.deleteAdminCredential(targetId);
          showBanner("success", `Removed staff account '${cred.email}' from PostgreSQL.`);
          await loadCredentials();
        } catch (err: any) {
          console.error("Backend account delete failed:", err);
          if (isAuthFailureError(err)) {
            handleSessionExpired();
          } else {
            const msg = err?.message || "Failed to delete staff account from PostgreSQL.";
            setCredentialsError(msg);
            showBanner("error", msg);
          }
        }
      },
    });
  };

  const handleUpdatePassword = async (cred: AdminCredential, newPass: string) => {
    const cleanPass = newPass.trim();
    if (cleanPass.length < 6) {
      showBanner("error", "New password must be at least 6 characters long.");
      return;
    }

    setCredentialsError(null);
    try {
      const targetId = cred.id || cred.email.toLowerCase();
      await authApi.updateAdminCredential(targetId, {
        password: cleanPass,
      });
      setEditingCredId(null);
      setEditingCredPassword("");
      showBanner("success", `Password updated in PostgreSQL for ${cred.email}.`);
      await loadCredentials();
    } catch (err: any) {
      console.error("Admin password update failed:", err);
      if (isAuthFailureError(err)) {
        handleSessionExpired();
      } else {
        const msg = err?.message || "Failed to update password in PostgreSQL.";
        setCredentialsError(msg);
        showBanner("error", msg);
      }
    }
  };

  const handleCustomLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError("");

    const emailLower = loginEmail.toLowerCase().trim();

    try {
      // Direct live login to Node.js + PostgreSQL backend API
      const res = await authApi.login(emailLower, loginPassword);
      setCurrentUserEmail(res.user.email);
      setIsAdminLoggedIn(true);
      setIsSandboxMode(false);
      setLoginEmail("");
      setLoginPassword("");
    } catch (apiErr: any) {
      console.warn("Backend API login error:", apiErr);
      const errMsg = apiErr?.message || "Invalid email or password. Please verify your credentials or run the admin seed command.";
      setLoginError(errMsg);
      setIsAdminLoggedIn(false);
    }
  };
  
  // Safe helper to write to localStorage without crashing on QuotaExceededError
  const safeSetStoriesStorage = (stories: SuccessStory[]) => {
    try {
      localStorage.setItem("global_passages_v3_stories", JSON.stringify(stories));
    } catch (quotaErr) {
      console.warn("Storage quota warning, caching lightweight records:", quotaErr);
      try {
        const lightweight = stories.map((s) => ({
          ...s,
          clientPic: s.clientPic && s.clientPic.startsWith("data:") ? "" : s.clientPic,
          visaStamp: s.visaStamp && s.visaStamp.startsWith("data:") ? "" : s.visaStamp,
        }));
        localStorage.setItem("global_passages_v3_stories", JSON.stringify(lightweight));
      } catch (_e) {
        // Ignore fallback write failure
      }
    }
  };

  // New story form fields
  const [storyName, setStoryName] = useState("");
  const [storyCountry, setStoryCountry] = useState("");
  const [storyStream, setStoryStream] = useState("");
  const [storyReview, setStoryReview] = useState("");
  const [storyRating, setStoryRating] = useState(5);
  const [storyPicBase64, setStoryPicBase64] = useState<string | null>(null);
  const [storyStampBase64, setStoryStampBase64] = useState<string | null>(null);
  const [storyPicFileName, setStoryPicFileName] = useState("");
  const [storyStampFileName, setStoryStampFileName] = useState("");
  const [storyVisaGrantDate, setStoryVisaGrantDate] = useState("");
  const [editingStoryId, setEditingStoryId] = useState<string | null>(null);
  
  // Image raw and compressed size trackers
  const [storyPicRawSize, setStoryPicRawSize] = useState<number | null>(null);
  const [storyPicCompSize, setStoryPicCompSize] = useState<number | null>(null);
  const [storyStampRawSize, setStoryStampRawSize] = useState<number | null>(null);
  const [storyStampCompSize, setStoryStampCompSize] = useState<number | null>(null);

  // Real-time quality verification factors
  const isNameValid = storyName.trim().length >= 3;
  const hasFirstAndLastName = storyName.trim().split(/\s+/).filter(Boolean).length >= 2;
  const isCountrySelected = storyCountry !== "";
  const isProgramValid = storyStream.trim().length >= 4;
  const isVisaDateValid = storyVisaGrantDate.trim().length === 0 || storyVisaGrantDate.trim().length >= 3;
  const isTestimonialValid = storyReview.trim().length >= 20;

  // Maximum recommended RAW size limit: 15MB
  const isPicSizeOk = storyPicRawSize === null || storyPicRawSize <= 15 * 1024 * 1024;
  const isStampSizeOk = storyStampRawSize === null || storyStampRawSize <= 15 * 1024 * 1024;

  const isFormPerfect = isNameValid && hasFirstAndLastName && isCountrySelected && isProgramValid && isVisaDateValid && isTestimonialValid && isPicSizeOk && isStampSizeOk;
  
  // Load Success Stories on Panel Open and on Mount
  const fetchLiveStories = async () => {
    try {
      const backendStories = await storiesApi.getAll();
      if (Array.isArray(backendStories)) {
        const mappedStories: SuccessStory[] = backendStories.map((item) => ({
          id: item.legacyId || item.id,
          name: item.name,
          city: item.city,
          stream: item.stream,
          review: item.review,
          rating: item.rating,
          clientPic: item.clientPic || "",
          visaStamp: item.visaStamp || "",
          maskedName: item.maskedName || "A*** S***",
          stampId: item.stampId || `STAMP-${item.id.slice(-4)}`,
          visaGrantDate: item.visaGrantDate || "",
        }));
        setActiveStories(mappedStories);
        safeSetStoriesStorage(mappedStories);
      }
    } catch (err) {
      console.warn("Backend API stories fetch offline or loading, using local cache:", err);
    }
  };

  useEffect(() => {
    let localStories: SuccessStory[] = [];
    const stored = typeof window !== "undefined" ? localStorage.getItem("global_passages_v3_stories") : null;
    if (stored) {
      try {
        localStories = JSON.parse(stored) as SuccessStory[];
      } catch (_e) {
        localStories = [...DEFAULT_MOCK_STORIES];
      }
    } else {
      localStories = [...DEFAULT_MOCK_STORIES];
    }
    setActiveStories(localStories);
    fetchLiveStories();
  }, [isOpen]);

  const saveStoriesToStorage = async (updated: SuccessStory[]) => {
    setActiveStories(updated);
    safeSetStoriesStorage(updated);
    window.dispatchEvent(new Event("storage"));
    window.dispatchEvent(new Event("localStoriesUpdated"));
  };

  // Check backend health and existing session on mount
  useEffect(() => {
    // Check backend health status (status === "ok" indicates backend availability)
    healthApi.check()
      .then((health) => {
        if (health && health.status === "ok") {
          setDbStatus("ACTIVE");
          setErrorLogs(null);
        }
      })
      .catch((err) => {
        console.warn("Backend health probe notice:", err?.message || err);
      });

    authApi.getCurrentUser()
      .then((user) => {
        if (user && user.email) {
          setCurrentUserEmail(user.email);
          setIsAdminLoggedIn(true);
          setIsSandboxMode(false);
        }
      })
      .catch(() => {
        // Not logged in or token expired
      });
  }, []);

  // Load Submissions
  useEffect(() => {
    if (!isOpen) return;
    if (!isAdminLoggedIn && !isSandboxMode) return;

    setLoading(true);
    let unsubscribeFirestore: (() => void) | null = null;

    if (isSandboxMode) {
      // Load purely from simulated cache
      const fetchLocalData = () => {
        const cached = localStorage.getItem("unihelp_local_submissions");
        if (cached) {
          try {
            setSubmissions(JSON.parse(cached));
          } catch (e) {
            setSubmissions([]);
          }
        } else {
          // Seed with dummy data for high fidelity presentation
          const dummySeeds: Submission[] = [
            {
              id: "sub-seed-1",
              name: "Amara Khan",
              email: "amara.k@gmail.com",
              phone: "+92 321 4567890",
              city: "Lahore",
              service: "University Admissions",
              message: "I completed my F.Sc pre-engineering with 92% marks. Seeking fully-subsidized routes in Germany (TUM) or outstanding scholarships in Barcelona. Please share deadlines.",
              status: "NEW",
              createdAt: "2026-05-19T14:30:00.000Z",
              updatedAt: "2026-05-19T14:30:00.000Z",
              notes: ""
            },
            {
              id: "sub-seed-2",
              name: "Zainab Al-Mansoori",
              email: "zainab.mansoor@yahoo.com",
              phone: "+974 5551 2345",
              city: "Doha",
              service: "Visa Guidance",
              message: "Required detailed visa counsel on tier-4 sponsorship structures for the United Kingdom. I have received my CAS statement from Oxford.",
              status: "CONTACTED",
              createdAt: "2026-05-18T09:12:00.000Z",
              updatedAt: "2026-05-18T10:00:00.000Z",
              notes: "Sent introductory whatsapp message. Scheduled virtual interview slot."
            },
            {
              id: "sub-seed-3",
              name: "Devon Miller",
              email: "m.devon@gmail.com",
              phone: "+1 617 890 1234",
              city: "Dubai",
              service: "Scholarship Assistance",
              message: "Looking for scholarships in Canada for Masters in Robotics. Completed my IELTS with an 8.0 overall track.",
              status: "RESOLVED",
              createdAt: "2026-05-15T18:22:00.000Z",
              updatedAt: "2026-05-16T15:30:00.000Z",
              notes: "Connected directly with our senior Canada Admissions head. Student got standard tuition waiver options."
            }
          ];
          localStorage.setItem("unihelp_local_submissions", JSON.stringify(dummySeeds));
          setSubmissions(dummySeeds);
        }
        setDbStatus("UNCONFIGURED");
        setLoading(false);
      };

      fetchLocalData();
    } else {
      // Attempt live PostgreSQL API sync
      submissionsApi.getAll()
        .then((res) => {
          if (res && res.items) {
            const items: Submission[] = res.items.map((sub: any) => ({
              id: sub.id,
              name: sub.name || "",
              email: sub.email || "",
              phone: sub.phone || "",
              city: sub.city || "",
              service: sub.service || "",
              message: sub.message || "",
              status: sub.status || "NEW",
              notes: sub.notes || "",
              createdAt: sub.createdAt || new Date().toISOString(),
              updatedAt: sub.updatedAt,
              source: "database"
            }));
            setSubmissions(items);
            setDbStatus("ACTIVE");
            setErrorLogs(null);
            setLoading(false);
          }
        })
        .catch((error) => {
          console.warn("API submissions fetch failed, falling back to local storage:", error);
          setErrorLogs(error.message);
          setDbStatus("OFFLINE");
          setLoading(false);
          const cached = localStorage.getItem("unihelp_local_submissions");
          if (cached) {
            setSubmissions(JSON.parse(cached));
          }
        });
    }

    return () => {
      if (unsubscribeFirestore) unsubscribeFirestore();
    };
  }, [isOpen, isAdminLoggedIn, isSandboxMode]);

  // Auth Functions
  const handleGoogleLogin = async () => {
    setLoginError("Please sign in using your administrator email and password.");
  };

  const handleLogout = async () => {
    try {
      await authApi.logout();
    } catch (err) {
      console.warn("Logout error:", err);
    } finally {
      setCurrentUserEmail(null);
      setIsAdminLoggedIn(false);
      setIsSandboxMode(false);
      setSelectedInquiry(null);
      setSubmissions([]);
      setAdminCredentials([]);
      setStatusBanner(null);
    }
  };

  const enterSandboxDirectly = async () => {
    setLoading(true);
    setCurrentUserEmail("sandbox@unihelp.com");
    setIsAdminLoggedIn(true);
    setIsSandboxMode(true);
    setLoading(false);
  };

  // Status and Notes Management Operations (Authoritative PostgreSQL first)
  const handleUpdateStatus = async (inquiryId: string, newStatus: "NEW" | "CONTACTED" | "RESOLVED" | "DELETED") => {
    setUpdatingId(inquiryId);
    const rightNow = new Date().toISOString();

    if (isSandboxMode || !getAuthToken()) {
      const updatedList = submissions.map((item) =>
        item.id === inquiryId ? { ...item, status: newStatus, updatedAt: rightNow } : item
      );
      setSubmissions(updatedList);
      localStorage.setItem("unihelp_local_submissions", JSON.stringify(updatedList));
      if (selectedInquiry?.id === inquiryId) {
        setSelectedInquiry((prev) => (prev ? { ...prev, status: newStatus, updatedAt: rightNow } : null));
      }
      setUpdatingId(null);
      return;
    }

    try {
      const saved = await submissionsApi.update(inquiryId, {
        status: newStatus as any,
      });
      const updatedList = submissions.map((item) =>
        item.id === inquiryId
          ? { ...item, status: (saved?.status as any) || newStatus, updatedAt: saved?.updatedAt || rightNow }
          : item
      );
      setSubmissions(updatedList);
      localStorage.setItem("unihelp_local_submissions", JSON.stringify(updatedList));
      if (selectedInquiry?.id === inquiryId) {
        setSelectedInquiry((prev) =>
          prev
            ? { ...prev, status: (saved?.status as any) || newStatus, updatedAt: saved?.updatedAt || rightNow }
            : null
        );
      }
      showBanner("success", `Inquiry status updated to ${newStatus} in PostgreSQL.`);
    } catch (err: any) {
      console.error("Backend API status update failed:", err);
      if (isAuthFailureError(err)) {
        handleSessionExpired();
      } else {
        showBanner("error", err?.message || "Failed to update inquiry status in PostgreSQL.");
      }
    } finally {
      setUpdatingId(null);
    }
  };

  const handleSaveNotes = async () => {
    if (!selectedInquiry) return;
    setLoading(true);
    const rightNow = new Date().toISOString();

    if (isSandboxMode || !getAuthToken()) {
      const updatedList = submissions.map((item) =>
        item.id === selectedInquiry.id ? { ...item, notes: adminNotesText, updatedAt: rightNow } : item
      );
      setSubmissions(updatedList);
      localStorage.setItem("unihelp_local_submissions", JSON.stringify(updatedList));
      setSelectedInquiry((prev) => (prev ? { ...prev, notes: adminNotesText, updatedAt: rightNow } : null));
      setLoading(false);
      return;
    }

    try {
      const saved = await submissionsApi.update(selectedInquiry.id, {
        notes: adminNotesText,
      });
      const updatedList = submissions.map((item) =>
        item.id === selectedInquiry.id
          ? { ...item, notes: saved?.notes ?? adminNotesText, updatedAt: saved?.updatedAt || rightNow }
          : item
      );
      setSubmissions(updatedList);
      localStorage.setItem("unihelp_local_submissions", JSON.stringify(updatedList));
      setSelectedInquiry((prev) =>
        prev
          ? { ...prev, notes: saved?.notes ?? adminNotesText, updatedAt: saved?.updatedAt || rightNow }
          : null
      );
      showBanner("success", "Counselor notes saved to PostgreSQL.");
    } catch (err: any) {
      console.error("Backend API save notes failed:", err);
      if (isAuthFailureError(err)) {
        handleSessionExpired();
      } else {
        showBanner("error", err?.message || "Failed to save notes to PostgreSQL.");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteInquiry = (inquiryId: string) => {
    setPendingConfirm({
      title: "Delete Inquiry Record",
      message: "Are you sure you want to permanently delete this student inquiry from PostgreSQL?",
      confirmLabel: "Delete Inquiry",
      onConfirm: async () => {
        setPendingConfirm(null);
        setUpdatingId(inquiryId);

        if (isSandboxMode || !getAuthToken()) {
          const updatedList = submissions.filter((item) => item.id !== inquiryId);
          setSubmissions(updatedList);
          localStorage.setItem("unihelp_local_submissions", JSON.stringify(updatedList));
          if (selectedInquiry?.id === inquiryId) setSelectedInquiry(null);
          setUpdatingId(null);
          return;
        }

        try {
          await submissionsApi.delete(inquiryId);
          const updatedList = submissions.filter((item) => item.id !== inquiryId);
          setSubmissions(updatedList);
          localStorage.setItem("unihelp_local_submissions", JSON.stringify(updatedList));
          if (selectedInquiry?.id === inquiryId) {
            setSelectedInquiry(null);
          }
          showBanner("success", "Inquiry permanently deleted from PostgreSQL.");
        } catch (err: any) {
          console.error("Backend API delete failed:", err);
          if (isAuthFailureError(err)) {
            handleSessionExpired();
          } else {
            showBanner("error", err?.message || "Failed to delete inquiry from PostgreSQL.");
          }
        } finally {
          setUpdatingId(null);
        }
      },
    });
  };

  // Inspect selection
  const handleOpenInspect = (inquiry: Submission) => {
    setSelectedInquiry(inquiry);
    setAdminNotesText(inquiry.notes || "");
  };

  // Compress image helper using canvas to keep Firestore document & local storage footprint small (under 100KB)
  const compressImage = (base64Str: string, maxWidth = 350, maxHeight = 350, quality = 0.75): Promise<string> => {
    return new Promise((resolve) => {
      // If it's a PDF, we don't attempt to draw it on canvas. Return original base64
      if (base64Str.startsWith("data:application/pdf")) {
        resolve(base64Str);
        return;
      }

      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }

        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          const compressed = canvas.toDataURL("image/jpeg", quality);
          resolve(compressed);
        } else {
          resolve(base64Str);
        }
      };
      img.onerror = () => {
        resolve(base64Str);
      };
      img.src = base64Str;
    });
  };

  // Helper to calculate estimated size in bytes from base64 string
  const getBase64Size = (base64String: string | null): number => {
    if (!base64String) return 0;
    if (base64String.startsWith("http")) return 0; // External URLs yield 0
    const base64Content = base64String.includes(",") 
      ? base64String.substring(base64String.indexOf(",") + 1) 
      : base64String;
    return Math.round((base64Content.length * 3) / 4);
  };

  // File change helper for Success Story attachments
  const handleStoryFileChange = (e: React.ChangeEvent<HTMLInputElement>, type: "pic" | "stamp") => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (type === "pic") {
      setStoryPicFileName(file.name);
      setStoryPicRawSize(file.size);
      setStoryPicCompSize(null);
    } else {
      setStoryStampFileName(file.name);
      setStoryStampRawSize(file.size);
      setStoryStampCompSize(null);
    }

    const reader = new FileReader();
    reader.onload = async (event) => {
      if (event.target?.result && typeof event.target.result === "string") {
        try {
          // Compress image to ensure it is small (typically 10KB - 30KB for portrait, and 60KB - 120KB for high-quality readable visa stamp)
          // For portrait ('pic'), 220x220 is pristine. For visa stamp ('stamp'), 950x1200 keeps all text sharp and legible while easily sitting under 1MB Firestore limitations.
          const compressed = type === "pic" 
            ? await compressImage(event.target.result, 220, 220, 0.75) 
            : await compressImage(event.target.result, 950, 1200, 0.85);
          const compSizeInBytes = getBase64Size(compressed);

          if (type === "pic") {
            setStoryPicBase64(compressed);
            setStoryPicCompSize(compSizeInBytes);
          } else {
            setStoryStampBase64(compressed);
            setStoryStampCompSize(compSizeInBytes);
          }
        } catch (err) {
          console.warn("Failed compression, saving raw Base64:", err);
          const rawBase64 = event.target.result;
          const rawSizeInBytes = getBase64Size(rawBase64);

          if (type === "pic") {
            setStoryPicBase64(rawBase64);
            setStoryPicCompSize(rawSizeInBytes);
          } else {
            setStoryStampBase64(rawBase64);
            setStoryStampCompSize(rawSizeInBytes);
          }
        }
      }
    };
    reader.readAsDataURL(file);
  };

  // Start editing a success story pre-filling the controls
  const handleStartEditStory = (story: SuccessStory) => {
    setEditingStoryId(story.id);
    setStoryName(story.name);
    setStoryCountry(story.city);
    setStoryStream(story.stream);
    setStoryVisaGrantDate(story.visaGrantDate || "");
    
    setStoryReview(story.review.trim());
    setStoryRating(story.rating);
    setStoryPicBase64(story.clientPic);
    setStoryStampBase64(story.visaStamp);
    setStoryPicFileName(story.clientPic ? "Preserved Image" : "");
    setStoryStampFileName(story.visaStamp ? "Preserved Stamp" : "");

    // Populate sizes from base64 strings
    const picEstSize = story.clientPic ? getBase64Size(story.clientPic) : null;
    const stampEstSize = story.visaStamp ? getBase64Size(story.visaStamp) : null;
    setStoryPicRawSize(picEstSize);
    setStoryPicCompSize(picEstSize);
    setStoryStampRawSize(stampEstSize);
    setStoryStampCompSize(stampEstSize);
  };

  // Cancel edit mode and clear state values
  const handleCancelEditStory = () => {
    setEditingStoryId(null);
    setStoryName("");
    setStoryCountry("");
    setStoryStream("");
    setStoryReview("");
    setStoryRating(5);
    setStoryPicBase64(null);
    setStoryStampBase64(null);
    setStoryPicFileName("");
    setStoryStampFileName("");
    setStoryVisaGrantDate("");
    setStoryPicRawSize(null);
    setStoryPicCompSize(null);
    setStoryStampRawSize(null);
    setStoryStampCompSize(null);
  };

  // Submit to add a new Success Story (or update an existing one) — PostgreSQL authoritative
  const handleAddSuccessStory = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!storyName.trim() || !storyReview.trim()) {
      showBanner("error", "Please fill in Student Name and Testimonial Review.");
      return;
    }

    if (!storyCountry) {
      showBanner("error", "Please select a Travel Country.");
      return;
    }

    if (!storyStream.trim()) {
      showBanner("error", "Please enter Selected Program / Stream.");
      return;
    }

    if (!getAuthToken()) {
      handleSessionExpired();
      return;
    }

    // Mask name
    const nameParts = storyName.trim().split(" ");
    let maskedName = "";
    if (nameParts.length > 1) {
      const p1 = nameParts[0];
      const p2 = nameParts[1];
      maskedName = `${p1.charAt(0)}***${p1.charAt(p1.length - 1)} ${p2.charAt(0)}***${p2.charAt(p2.length - 1)}`.toUpperCase();
    } else {
      maskedName = `${storyName.charAt(0)}*****`.toUpperCase();
    }

    const picSize = storyPicBase64 ? getBase64Size(storyPicBase64) : 0;
    const stampSize = storyStampBase64 ? getBase64Size(storyStampBase64) : 0;
    if (picSize > 15 * 1024 * 1024 || stampSize > 15 * 1024 * 1024) {
      showBanner("error", "One of your uploaded images exceeds 15MB. Please choose a smaller file.");
      return;
    }

    const broadcastStories = (updated: SuccessStory[]) => {
      setActiveStories(updated);
      safeSetStoriesStorage(updated);
      window.dispatchEvent(new Event("storage"));
      window.dispatchEvent(new Event("localStoriesUpdated"));
      window.dispatchEvent(new CustomEvent("storiesChanged", { detail: updated }));
      if (typeof window !== "undefined" && "BroadcastChannel" in window) {
        try {
          const ch = new BroadcastChannel("unihelp_stories_channel");
          ch.postMessage({ type: "STORIES_UPDATED", stories: updated });
          ch.close();
        } catch (_e) {}
      }
    };

    setLoading(true);
    try {
      if (editingStoryId) {
        const finalPic = storyPicBase64 ? storyPicBase64 : "";
        const finalStamp = storyStampBase64 ? storyStampBase64 : "";
        const existingStory = activeStories.find((s) => s.id === editingStoryId);

        const payload = {
          name: storyName.trim(),
          city: storyCountry,
          stream: storyStream.trim(),
          review: storyReview.trim(),
          rating: storyRating,
          clientPic: finalPic || existingStory?.clientPic || "",
          visaStamp: finalStamp || existingStory?.visaStamp || "",
          maskedName,
          stampId: existingStory?.stampId || `STAMP-${Math.floor(100 + Math.random() * 900)}`,
          visaGrantDate: storyVisaGrantDate,
          isPublished: true,
        };

        // 1. Authoritative PostgreSQL update FIRST
        const saved = await storiesApi.update(editingStoryId, payload);

        const updatedStory: SuccessStory = {
          id: saved?.legacyId || saved?.id || editingStoryId,
          name: saved?.name || payload.name,
          city: saved?.city || payload.city,
          stream: saved?.stream || payload.stream,
          review: saved?.review || payload.review,
          rating: saved?.rating ?? payload.rating,
          clientPic: saved?.clientPic ?? payload.clientPic,
          visaStamp: saved?.visaStamp ?? payload.visaStamp,
          maskedName: saved?.maskedName || payload.maskedName,
          stampId: saved?.stampId || payload.stampId,
          visaGrantDate: saved?.visaGrantDate ?? payload.visaGrantDate,
        };

        const updated = activeStories.map((story) =>
          story.id === editingStoryId ? updatedStory : story
        );
        broadcastStories(updated);
        setEditingStoryId(null);
        showBanner("success", `Updated "${updatedStory.name}" in PostgreSQL and synced live!`);
      } else {
        const finalPic = storyPicBase64
          ? storyPicBase64
          : `https://placehold.co/150x150/1d4ed8/ffffff?text=${encodeURIComponent(storyName.charAt(0).toUpperCase())}`;
        const finalStamp = storyStampBase64
          ? storyStampBase64
          : "https://images.unsplash.com/photo-1554118811-1e0d58224f24?w=500&h=400&fit=crop";

        const randStamp = Math.floor(100 + Math.random() * 900);
        const stampId = `${storyCountry.slice(0, 2).toUpperCase()}-STAMP-${randStamp}`;
        const clientId = "story-" + Date.now();

        // 1. Authoritative PostgreSQL creation FIRST
        const saved = await storiesApi.create({
          id: clientId,
          name: storyName.trim(),
          city: storyCountry,
          stream: storyStream.trim(),
          review: storyReview.trim(),
          rating: storyRating,
          clientPic: finalPic,
          visaStamp: finalStamp,
          maskedName,
          stampId,
          visaGrantDate: storyVisaGrantDate,
          isPublished: true,
        });

        const persistedStory: SuccessStory = {
          id: saved?.legacyId || saved?.id || clientId,
          name: saved?.name || storyName.trim(),
          city: saved?.city || storyCountry,
          stream: saved?.stream || storyStream.trim(),
          review: saved?.review || storyReview.trim(),
          rating: saved?.rating ?? storyRating,
          clientPic: saved?.clientPic ?? finalPic,
          visaStamp: saved?.visaStamp ?? finalStamp,
          maskedName: saved?.maskedName || maskedName,
          stampId: saved?.stampId || stampId,
          visaGrantDate: saved?.visaGrantDate ?? storyVisaGrantDate,
        };

        const updated = [persistedStory, ...activeStories.filter((s) => s.id !== persistedStory.id)];
        broadcastStories(updated);
        showBanner("success", `Published "${persistedStory.name}" to PostgreSQL and synced live!`);
      }

      // Reset fields ONLY after PostgreSQL confirmed persistence
      setStoryName("");
      setStoryCountry("");
      setStoryStream("");
      setStoryReview("");
      setStoryRating(5);
      setStoryPicBase64(null);
      setStoryStampBase64(null);
      setStoryPicFileName("");
      setStoryStampFileName("");
      setStoryVisaGrantDate("");
      setStoryPicRawSize(null);
      setStoryPicCompSize(null);
      setStoryStampRawSize(null);
      setStoryStampCompSize(null);
    } catch (apiErr: any) {
      console.error("Backend API story save failed:", apiErr);
      if (isAuthFailureError(apiErr)) {
        handleSessionExpired();
      } else {
        showBanner(
          "error",
          `Could not save story to PostgreSQL: ${apiErr?.message || "Server rejected request."}`
        );
      }
    } finally {
      setLoading(false);
    }
  };

  // Delete an existing success story from PostgreSQL first
  const handleDeleteSuccessStory = (storyId: string) => {
    setPendingConfirm({
      title: "Delete Success Story",
      message: "Permanently remove this Success Story from PostgreSQL and the live website?",
      confirmLabel: "Delete Story",
      onConfirm: async () => {
        setPendingConfirm(null);
        if (!getAuthToken()) {
          handleSessionExpired();
          return;
        }
        try {
          await storiesApi.delete(storyId);
          const updated = activeStories.filter((story) => story.id !== storyId);
          setActiveStories(updated);
          safeSetStoriesStorage(updated);
          window.dispatchEvent(new Event("storage"));
          window.dispatchEvent(new Event("localStoriesUpdated"));
          window.dispatchEvent(new CustomEvent("storiesChanged", { detail: updated }));
          if (typeof window !== "undefined" && "BroadcastChannel" in window) {
            try {
              const ch = new BroadcastChannel("unihelp_stories_channel");
              ch.postMessage({ type: "STORIES_UPDATED", stories: updated });
              ch.close();
            } catch (_e) {}
          }
          showBanner("success", "Success story deleted from PostgreSQL.");
        } catch (apiErr: any) {
          console.error("Backend API delete story failed:", apiErr);
          if (isAuthFailureError(apiErr)) {
            handleSessionExpired();
          } else {
            showBanner(
              "error",
              `Could not delete story from PostgreSQL: ${apiErr?.message || "Delete failed."}`
            );
          }
        }
      },
    });
  };

  // Reset success stories registry to original defaults
  const handleResetSuccessStories = () => {
    setPendingConfirm({
      title: "Restore Default Stories",
      message: "Restore default entries and sync them to PostgreSQL?",
      confirmLabel: "Restore Defaults",
      onConfirm: async () => {
        setPendingConfirm(null);
        await saveStoriesToStorage(DEFAULT_MOCK_STORIES);
        showBanner("info", "Default stories loaded. Click 'Sync to PostgreSQL' to overwrite server records.");
      },
    });
  };

  // Manually force-sync all local success stories to backend database via POST /api/stories/sync
  const handleSyncLocalToDatabase = async () => {
    const token = getAuthToken();
    if (!token) {
      handleSessionExpired();
      return;
    }

    setLoading(true);
    try {
      const syncRes = await storiesApi.sync(activeStories);
      await fetchLiveStories();

      if (typeof window !== "undefined" && "BroadcastChannel" in window) {
        try {
          const ch = new BroadcastChannel("unihelp_stories_channel");
          ch.postMessage({ type: "STORIES_UPDATED", stories: activeStories });
          ch.close();
        } catch (_e) {}
      }

      const count = typeof syncRes?.count === "number" ? syncRes.count : activeStories.length;
      showBanner("success", `Synchronized ${count} success stories to live PostgreSQL database.`);
    } catch (err: any) {
      console.error("Sync error:", err);
      if (isAuthFailureError(err)) {
        handleSessionExpired();
      } else {
        showBanner(
          "error",
          `Error syncing stories to live database: ${err?.message || "Failed to synchronize stories"}`
        );
      }
    } finally {
      setLoading(false);
    }
  };

  // Clear success stories compiler form fields
  const handleClearSuccessStoryForm = () => {
    setStoryName("");
    setStoryCountry("");
    setStoryStream("");
    setStoryReview("");
    setStoryRating(5);
    setStoryPicBase64(null);
    setStoryStampBase64(null);
    setStoryPicFileName("");
    setStoryStampFileName("");
    setStoryVisaGrantDate("");
    setEditingStoryId(null);
    setStoryPicRawSize(null);
    setStoryPicCompSize(null);
    setStoryStampRawSize(null);
    setStoryStampCompSize(null);
  };

  if (!isOpen) return null;

  // Filter Submissions
  const filteredSubmissions = submissions.filter((uni) => {
    const matchesSearch = 
      uni.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      uni.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
      uni.phone.toLowerCase().includes(searchQuery.toLowerCase()) ||
      uni.message.toLowerCase().includes(searchQuery.toLowerCase());

    const matchesStatus = statusFilter === "ALL" ? true : uni.status === statusFilter;
    const matchesCity = cityFilter === "ALL" ? true : uni.city === cityFilter;
    const matchesService = serviceFilter === "ALL" ? true : uni.service === serviceFilter;

    return matchesSearch && matchesStatus && matchesCity && matchesService;
  });

  // Unique lists for filtering dropdowns
  const uniqueCities = ["ALL", ...Array.from(new Set(submissions.map(s => s.city)))];
  const uniqueServices = ["ALL", ...Array.from(new Set(submissions.map(s => s.service)))];

  // Helper Stats
  const statTotal = submissions.length;
  const statNew = submissions.filter(s => s.status === "NEW").length;
  const statContacted = submissions.filter(s => s.status === "CONTACTED").length;
  const statResolved = submissions.filter(s => s.status === "RESOLVED").length;

  return (
    <div className={isFullPage ? "w-full min-h-[85vh] text-slate-100 flex flex-col relative" : "fixed inset-0 z-50 flex items-stretch justify-end bg-black/60 backdrop-blur-sm animate-fade-in"}>
      
      {/* Drawer or Page block Container */}
      <div className={isFullPage ? "w-full bg-slate-900 border border-slate-800/80 rounded-3xl text-slate-100 flex flex-col h-full min-h-[720px] shadow-2xl relative overflow-hidden" : "w-full max-w-6xl bg-slate-900 border-l border-slate-800 text-slate-100 flex flex-col h-full shadow-2xl animate-slide-in relative"}>
        
        {/* Module Header */}
        <div className="p-6 border-b border-slate-800 bg-slate-950 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-brand-gold-500/10 text-brand-gold-400 rounded-lg border border-brand-gold-500/20">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display font-bold text-lg text-white">Counseling Appointment Control Center</h2>
              <p className="text-slate-400 text-xs">Verify student submissions, schedule profiles metrics & monitor allocations</p>
            </div>
          </div>
          <button 
            onClick={onClose}
            className={isFullPage 
              ? "px-4 py-2 bg-slate-950 hover:bg-slate-850 text-slate-350 hover:text-white rounded-xl text-xs font-bold font-sans transition flex items-center gap-1.5 border border-slate-800 cursor-pointer uppercase" 
              : "p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition duration-250 cursor-pointer"
            }
          >
            {isFullPage ? "← Back to Website" : <X className="h-5 w-5" />}
          </button>
        </div>

        {/* Dynamic Auth Layer view */}
        {!isAdminLoggedIn && !isSandboxMode ? (
          <div className={`flex-1 flex ${isFullPage ? "flex-col lg:flex-row items-stretch" : "flex-col items-center justify-center"} p-6 md:p-10 max-w-5xl mx-auto gap-8 justify-center my-auto w-full`}>
            
            {isFullPage && (
              <div className="flex-1 select-text space-y-5 text-left pr-0 lg:pr-8 lg:border-r lg:border-slate-800 flex flex-col justify-center py-4">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[9px] font-extrabold tracking-widest bg-brand-gold-500/10 text-brand-gold-400 border border-brand-gold-500/20 uppercase w-fit">
                  🛡️ ADMINISTRATIVE SYSTEMS DIRECTIVE
                </span>
                <h3 className="font-display font-black text-2xl text-white tracking-tight leading-tight">
                  Counseling Team Workspace
                </h3>
                <p className="text-slate-400 text-xs leading-relaxed font-sans">
                  Welcome to the digital administrative desk of UniHelp Consultants. This workspace allows our local branch officers, visa compliance directors, and admissions managers to securely:
                </p>
                <div className="space-y-3.5 pt-2">
                  <div className="flex items-start gap-2 text-xs">
                    <span className="text-brand-gold-400 font-bold mt-0.5">✓</span>
                    <span className="text-slate-300"><strong>Team Account Provisioning</strong>: Setup distinct logins and passwords for any advisor. Assign assigned operation levels dynamically.</span>
                  </div>
                  <div className="flex items-start gap-2 text-xs">
                    <span className="text-brand-gold-400 font-bold mt-0.5">✓</span>
                    <span className="text-slate-300"><strong>Dossier Management</strong>: Review candidate inquiries, update progress milestones, and maintain client interaction logs.</span>
                  </div>
                  <div className="flex items-start gap-2 text-xs">
                    <span className="text-brand-gold-400 font-bold mt-0.5">✓</span>
                    <span className="text-slate-300"><strong>Success Profile Publisher</strong>: Update admissions stories, edit student feedback, and register immigration results visually.</span>
                  </div>
                </div>
              </div>
            )}

            <div className={`w-full ${isFullPage ? "max-w-md lg:w-1/2" : "max-w-md"} flex flex-col justify-center space-y-5 py-4`}>
              <div className="flex flex-col items-center text-center space-y-2">
                <div className="h-12 w-12 bg-slate-800 border border-slate-705 rounded-full flex items-center justify-center text-brand-gold-400 mb-1">
                  <Lock className="h-5 w-5 stroke-[1.5]" />
                </div>
                
                <div className="space-y-1">
                  <h3 className="font-display font-extrabold text-base text-white">Security Authentication Needed</h3>
                  <p className="text-slate-400 text-[11px] leading-relaxed">
                    General access to applicant portfolios and student counseling requests is restricted to certified administrators only.
                  </p>
                </div>
              </div>

              {/* Login Tabs Selector */}
              <div className="w-full flex bg-slate-950 p-1 rounded-xl border border-slate-850">
                <button
                  type="button"
                  onClick={() => setLoginTab("credentials")}
                  className={`flex-1 py-2 text-[11px] font-bold rounded-lg transition-all cursor-pointer ${
                    loginTab === "credentials"
                      ? "bg-brand-gold-500 text-slate-950 font-black"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Admissions Password Log In
                </button>
                <button
                  type="button"
                  onClick={() => setLoginTab("google")}
                  className={`flex-1 py-1 text-[11px] font-bold rounded-lg transition-all cursor-pointer ${
                    loginTab === "google"
                      ? "bg-brand-gold-500 text-slate-950 font-black"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Google Admin Sign In
                </button>
              </div>

              {loginTab === "credentials" ? (
                <form onSubmit={handleCustomLogin} className="w-full space-y-4 text-left">
                  {loginError && (
                    <div className="text-[10px] text-rose-450 bg-rose-500/10 p-2.5 text-center rounded border border-rose-500/20 font-semibold font-mono">
                      ⚠️ {loginError}
                    </div>
                  )}
                  <div>
                    <label className="text-[10px] uppercase font-bold tracking-wider text-slate-400 block mb-1">
                      Admissions Email
                    </label>
                    <input
                      type="email"
                      required
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                      placeholder="e.g. admin@unihelp.com"
                      className="w-full bg-slate-955 border border-slate-800 px-3.5 py-2 text-xs text-white rounded-lg focus:outline-none focus:ring-1 focus:ring-brand-gold-500 font-sans"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] uppercase font-bold tracking-wider text-slate-400 block mb-1">
                      Access Password
                    </label>
                    <input
                      type="password"
                      required
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full bg-slate-955 border border-slate-800 px-3.5 py-2 text-xs text-white rounded-lg focus:outline-none focus:ring-1 focus:ring-brand-gold-500 font-mono"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full py-2.5 bg-brand-gold-500 hover:bg-brand-gold-400 text-slate-950 rounded-xl font-sans font-black text-xs uppercase tracking-wider transition-all duration-200 outline-none cursor-pointer flex items-center justify-center gap-2 shadow-md hover:shadow-brand-gold-500/10"
                  >
                    <LogIn className="h-4 w-4" /> Sign In securely
                  </button>
                  {/* Credentials helper box removed for security */}
                </form>
            ) : (
              <div className="w-full space-y-3 pt-1">
                <button
                  onClick={handleGoogleLogin}
                  disabled={loading}
                  className="w-full py-2.5 bg-brand-gold-500 hover:bg-brand-gold-400 text-slate-950 rounded-xl font-sans font-bold text-xs uppercase tracking-wider transition focus:outline-none flex items-center justify-center gap-2 cursor-pointer disabled:opacity-55"
                >
                  <LogIn className="h-4 w-4" />
                  {loading ? "Verifying..." : "Sign In with Google"}
                </button>
                
                {/* Admin info banner */}
                <div className="bg-brand-gold-500/5 text-slate-400 text-[10px] font-mono p-2.5 rounded-lg border border-slate-800 leading-relaxed text-left">
                  <strong>Master Google Account</strong>: shaka.ahmadd@gmail.com
                </div>
              </div>
            )}
            </div>

            {errorLogs && (
              <p className="text-[10px] font-mono text-rose-450 bg-rose-500/5 p-2 rounded border border-rose-550 max-w-full truncate text-left">
                Detail Logs: {errorLogs}
              </p>
            )}
          </div>
        ) : (
          /* Live Panel Layout (Grid split: left is list & stats, right is sidebar detail) */
          <div className="flex-1 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden min-h-0 bg-slate-950">
            
            {/* Left side column: Stats, Filters, Table List */}
            <div className="flex-1 flex flex-col overflow-y-auto p-6 space-y-6 min-w-0">
              
              {/* Database & Account Connection Info Indicator */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 flex flex-wrap gap-4 items-center justify-between text-xs text-slate-300">
                <div className="flex items-center gap-2.5">
                  <div className={`p-1.5 rounded ${!getAuthToken() ? "bg-slate-800 text-amber-500 border border-amber-500/20" : "bg-emerald-500/15 text-emerald-400"}`}>
                    <Database className="h-4 w-4" />
                  </div>
                  <div>
                    <span className="font-semibold text-white">
                      Data Pipeline: {getAuthToken() ? "🚀 Live PostgreSQL Database" : "⚠️ Local Offline Mode (No Server Token)"}
                    </span>
                    <span className="text-slate-400 block text-[10px] mt-0.5">
                      {getAuthToken()
                        ? "Active backend authorization token — sync and changes persist to PostgreSQL"
                        : "Operating locally. Redeploy backend in Dokploy to register admin and enable live database sync."}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {onNavigate && (
                    <>
                      <button
                        type="button"
                        onClick={() => onNavigate("/admin/vault")}
                        className="px-2.5 py-1.5 text-[10px] uppercase font-bold text-slate-950 bg-brand-gold-500 hover:bg-brand-gold-400 rounded transition cursor-pointer flex items-center gap-1"
                      >
                        <FolderOpen className="h-3 w-3" /> Student Vaults
                      </button>
                      <a
                        href="/downloads/unihelp-autofill-extension.zip"
                        download="unihelp-autofill-extension.zip"
                        className="px-2.5 py-1.5 text-[10px] uppercase font-bold text-white bg-emerald-700 hover:bg-emerald-600 border border-emerald-600 rounded transition cursor-pointer flex items-center gap-1"
                        title="Download UniHelp AutoFill AI Chrome Extension (.zip)"
                      >
                        <Download className="h-3 w-3" /> Download Extension
                      </a>
                      <button
                        type="button"
                        onClick={() => onNavigate("/admin/extension-settings")}
                        className="px-2.5 py-1.5 text-[10px] uppercase font-bold text-blue-100 hover:text-white bg-[#1E3A8A] hover:bg-blue-800 border border-blue-700 rounded transition cursor-pointer flex items-center gap-1"
                      >
                        <Puzzle className="h-3 w-3 text-brand-gold-400" /> Sync Extension
                      </button>
                    </>
                  )}
                  <span className="text-slate-400">
                    Console User: <strong className="text-brand-gold-400 font-mono font-medium">{currentUserEmail === "sandbox@unihelp.com" ? "Sandbox Counsel Team" : (currentUserEmail || "Sandbox Counsel Team")}</strong>
                  </span>
                  <button 
                    onClick={handleLogout}
                    className="px-2.5 py-1.5 text-[10px] uppercase font-bold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-705 border border-slate-700 rounded transition cursor-pointer flex items-center gap-1"
                  >
                    <LogOut className="h-3 w-3" /> Sign Out
                  </button>
                </div>
              </div>

              {/* Module Tabs Navigation */}
              <div className="flex border-b border-slate-800 shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveTab("submissions")}
                  className={`px-5 py-3 text-xs font-bold uppercase tracking-wider transition-all duration-200 border-b-2 flex items-center gap-2 cursor-pointer ${
                    activeTab === "submissions"
                      ? "border-brand-gold-500 text-brand-gold-400 bg-slate-900/40"
                      : "border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-900/20"
                  }`}
                >
                  <MessageSquare className="h-4 w-4" />
                  Student Inquiries ({submissions.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("stories")}
                  className={`px-5 py-3 text-xs font-bold uppercase tracking-wider transition-all duration-200 border-b-2 flex items-center gap-2 cursor-pointer ${
                    activeTab === "stories"
                      ? "border-brand-gold-500 text-brand-gold-400 bg-slate-900/40"
                      : "border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-900/20"
                  }`}
                >
                  <Award className="h-4 w-4" />
                  Success Stories ({activeStories.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("credentials")}
                  className={`px-5 py-3 text-xs font-bold uppercase tracking-wider transition-all duration-200 border-b-2 flex items-center gap-2 cursor-pointer ${
                    activeTab === "credentials"
                      ? "border-brand-gold-500 text-brand-gold-400 bg-slate-900/40"
                      : "border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-900/20"
                  }`}
                >
                  <Shield className="h-4 w-4" />
                  Admin Access ({adminCredentials.length})
                </button>
              </div>

              {/* Global Inline Status Feedback Banner */}
              {statusBanner && (
                <div
                  className={`rounded-xl px-4 py-3 text-xs flex items-center justify-between gap-3 border ${
                    statusBanner.type === "success"
                      ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                      : statusBanner.type === "error"
                      ? "bg-rose-500/10 border-rose-500/30 text-rose-300"
                      : "bg-blue-500/10 border-blue-500/30 text-blue-200"
                  }`}
                >
                  <span className="font-medium leading-relaxed">{statusBanner.text}</span>
                  <button
                    type="button"
                    onClick={() => setStatusBanner(null)}
                    className="p-1 rounded hover:bg-white/10 transition cursor-pointer shrink-0"
                    title="Dismiss notification"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {/* Inline Confirmation Bar */}
              {pendingConfirm && (
                <div className="rounded-xl p-4 bg-amber-500/10 border border-amber-500/35 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5 text-left">
                    <div className="font-bold text-amber-300">{pendingConfirm.title}</div>
                    <div className="text-slate-200">{pendingConfirm.message}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setPendingConfirm(null)}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => pendingConfirm.onConfirm()}
                      className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold cursor-pointer"
                    >
                      {pendingConfirm.confirmLabel}
                    </button>
                  </div>
                </div>
              )}

              {activeTab === "stories" ? (
                /* Success Stories compilation & registries dashboard layout */
                <div className="space-y-4">
                  <div className="bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 p-4 rounded-xl text-xs space-y-1">
                    <strong className="font-bold text-emerald-300 block flex items-center gap-1.5">
                      <CheckCircle2 className="h-4.5 w-4.5 shrink-0" />
                      Live & Publicly Published
                    </strong>
                    <p className="text-slate-300 leading-relaxed font-sans">
                      All compiled success stories and visa approvals are published with <span className="font-semibold text-emerald-300">live public visibility</span> for all site visitors worldwide. Use the compiler below to release new alumni stories or edit existing records.
                    </p>
                  </div>
                  
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                  
                  {/* Left Column: Create Success Story Form */}
                  <div className="bg-slate-900 border border-slate-800 p-6 rounded-xl space-y-5">
                    <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                      <h3 className="font-display font-bold text-sm text-white uppercase tracking-wider flex items-center gap-2">
                        {editingStoryId ? (
                          <>
                            <Edit className="h-4 w-4 text-brand-gold-400" />
                            Update Success Profile
                          </>
                        ) : (
                          <>
                            <Plus className="h-4 w-4 text-brand-gold-400" />
                            Compile New Success Story
                          </>
                        )}
                      </h3>
                      <button
                        type="button"
                        onClick={handleClearSuccessStoryForm}
                        className="text-[10px] text-brand-gold-400 hover:text-white font-bold uppercase flex items-center gap-1 bg-amber-500/5 hover:bg-amber-500/15 px-2.5 py-1 rounded border border-amber-500/30 hover:border-amber-500/50 transition cursor-pointer"
                        title="Erase typed text/images and reset form for a clean new entry"
                      >
                        Clear Form / New Entry
                      </button>
                    </div>

                    <form onSubmit={handleAddSuccessStory} className="space-y-4">
                      {/* Student Name */}
                      <div>
                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1.5">Student Full Name</label>
                        <input
                          type="text"
                          required
                          value={storyName}
                          onChange={(e) => setStoryName(e.target.value)}
                          placeholder="e.g. Fazal Wadood"
                          className="w-full bg-slate-955 border border-slate-800/80 px-3 py-2 text-xs text-white rounded-lg focus:outline-none focus:ring-1 focus:ring-brand-gold-500 placeholder-slate-705"
                        />
                      </div>

                      {/* Flex grid for Destination, Stream & Visa Grant Date */}
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                          <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1.5">Travel Country</label>
                          <select
                            required
                            value={storyCountry}
                            onChange={(e) => setStoryCountry(e.target.value)}
                            className="w-full bg-slate-955 border border-slate-800/80 px-3 py-2 text-xs text-white rounded-lg focus:outline-none focus:ring-1 focus:ring-brand-gold-500"
                          >
                            <option value="">Select target country...</option>
                            <option value="Visa Approved">Visa Approved</option>
                            <option value="Germany">Germany</option>
                            <option value="United Kingdom">United Kingdom</option>
                            <option value="Australia">Australia</option>
                            <option value="Canada">Canada</option>
                            <option value="United States">United States</option>
                            <option value="France">France</option>
                            <option value="Spain">Spain</option>
                            <option value="Malaysia">Malaysia</option>
                            <option value="Qatar">Qatar</option>
                            <option value="Sweden">Sweden</option>
                          </select>
                        </div>

                        <div>
                          <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1.5">Selected Program</label>
                          <input
                            type="text"
                            required
                            value={storyStream}
                            onChange={(e) => setStoryStream(e.target.value)}
                            placeholder="e.g. Master's in Computer Science"
                            className="w-full bg-slate-955 border border-slate-800/80 px-3 py-2 text-xs text-white rounded-lg focus:outline-none focus:ring-1 focus:ring-brand-gold-500 placeholder-slate-705"
                          />
                        </div>

                        <div>
                          <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1.5 font-sans">Visa Grant Date</label>
                          <input
                            type="text"
                            value={storyVisaGrantDate}
                            onChange={(e) => setStoryVisaGrantDate(e.target.value)}
                            placeholder="e.g. June 10, 2026"
                            className="w-full bg-slate-955 border border-slate-800/80 px-3 py-2 text-xs text-white rounded-lg focus:outline-none focus:ring-1 focus:ring-brand-gold-500 placeholder-slate-705"
                          />
                        </div>
                      </div>

                      {/* Text testimonial */}
                      <div>
                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1.5">Student Interview / Testimonial</label>
                        <textarea
                          rows={4}
                          required
                          value={storyReview}
                          onChange={(e) => setStoryReview(e.target.value)}
                          placeholder="Our counselor guidelines made the visa and admission process entirely seamless..."
                          className="w-full bg-slate-955 border border-slate-800/80 p-3 text-xs text-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-brand-gold-500 placeholder-slate-700 font-sans"
                        />
                        <span className="text-[9px] text-slate-500 block mt-1">
                          Testimonial text is saved and published exactly as typed.
                        </span>
                      </div>

                      {/* Star score rating & Mask preview */}
                      <div>
                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1.5">Star Rating (1 - 5)</label>
                        <div className="flex items-center gap-1.5 bg-slate-955 border border-slate-800/80 px-3 py-2 rounded-lg w-fit">
                          {[1, 2, 3, 4, 5].map((num) => (
                            <button
                              type="button"
                              key={num}
                              onClick={() => setStoryRating(num)}
                              className="focus:outline-none cursor-pointer"
                            >
                              <Star className={`h-4.5 w-4.5 stroke-[2] ${storyRating >= num ? "fill-brand-gold-400 text-brand-gold-400" : "text-slate-700"}`} />
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Real-time Quality & Validation Check */}
                      <div className="bg-slate-905 border border-slate-800/70 p-4 rounded-xl space-y-3 font-sans">
                        <div className="flex items-center justify-between border-b border-slate-800/60 pb-2">
                          <div className="text-[10px] font-extrabold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                            <CheckCircle2 className={`h-4 w-4 ${isFormPerfect ? "text-emerald-400" : "text-amber-500"}`} />
                            Details Perfect & Quality Check
                          </div>
                          <span className={`text-[9px] px-2.5 py-0.5 rounded-full font-mono uppercase font-black tracking-wider border ${
                            isFormPerfect 
                              ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" 
                              : "bg-amber-500/5 text-amber-500 border-amber-500/10"
                          }`}>
                            {isFormPerfect ? "✨ perfect" : "⚠️ in progress"}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-2 text-[11px]">
                          {/* Student Name Check */}
                          <div className="flex items-center gap-1.5">
                            <span className={isNameValid && hasFirstAndLastName ? "text-emerald-400 font-bold" : "text-slate-650"}>
                              {isNameValid && hasFirstAndLastName ? "✓" : "○"}
                            </span>
                            <span className={isNameValid && hasFirstAndLastName ? "text-slate-200" : "text-slate-500"}>
                              Full Name (First and Last)
                            </span>
                          </div>

                          {/* Country Selected Check */}
                          <div className="flex items-center gap-1.5">
                            <span className={isCountrySelected ? "text-emerald-400 font-bold" : "text-slate-650"}>
                              {isCountrySelected ? "✓" : "○"}
                            </span>
                            <span className={isCountrySelected ? "text-slate-200" : "text-slate-500"}>
                              Travel country selected
                            </span>
                          </div>

                          {/* Program Check */}
                          <div className="flex items-center gap-1.5">
                            <span className={isProgramValid ? "text-emerald-400 font-bold" : "text-slate-650"}>
                              {isProgramValid ? "✓" : "○"}
                            </span>
                            <span className={isProgramValid ? "text-slate-200" : "text-slate-500"}>
                              Academic program entered
                            </span>
                          </div>

                          {/* Visa Grant Date Check */}
                          <div className="flex items-center gap-1.5">
                            <span className={isVisaDateValid ? "text-emerald-400 font-bold" : "text-slate-650"}>
                              {isVisaDateValid ? "✓" : "○"}
                            </span>
                            <span className={isVisaDateValid ? "text-slate-200" : "text-slate-500"}>
                              Visa grant date entered
                            </span>
                          </div>

                          {/* Testimonial Check */}
                          <div className="flex items-center gap-1.5">
                            <span className={isTestimonialValid ? "text-emerald-400 font-bold" : "text-slate-650"}>
                              {isTestimonialValid ? "✓" : "○"}
                            </span>
                            <span className={isTestimonialValid ? "text-slate-200" : "text-slate-500"}>
                              Testimonial review (&gt;=20 chars)
                            </span>
                          </div>

                          {/* File size Check */}
                          <div className="flex items-center gap-1.5">
                            <span className={isPicSizeOk && isStampSizeOk ? "text-emerald-400 font-bold" : "text-rose-400 font-bold"}>
                              {isPicSizeOk && isStampSizeOk ? "✓" : "✕"}
                            </span>
                            <span className={(isPicSizeOk && isStampSizeOk) ? "text-slate-200" : "text-rose-400 font-semibold"}>
                              Size conforms to limit (&lt;5MB)
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* File upload blocks */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                        {/* Student Image */}
                        <div className={`border border-dashed p-4 rounded-xl text-center relative overflow-hidden transition bg-slate-955 flex flex-col justify-between min-h-[125px] ${
                          !isPicSizeOk ? "border-rose-500/70 bg-rose-500/5" : "border-slate-800/80 hover:border-brand-gold-500/30"
                        }`}>
                          <input
                            key={storyPicFileName || "empty"}
                            type="file"
                            id="story-pic-upload"
                            accept="image/*,application/pdf"
                            onChange={(e) => handleStoryFileChange(e, "pic")}
                            className="hidden"
                          />
                          <label htmlFor="story-pic-upload" className="cursor-pointer space-y-1 block h-full">
                            {storyPicBase64 ? (
                              <div className="space-y-1.5">
                                {storyPicBase64.startsWith("data:application/pdf") ? (
                                  <div className="mx-auto h-12 w-12 rounded-lg bg-indigo-950/50 border border-indigo-500/30 flex items-center justify-center">
                                    <FileText className="h-6 w-6 text-indigo-400 animate-pulse" />
                                  </div>
                                ) : (
                                  <div className="mx-auto h-12 w-12 rounded-full overflow-hidden border-2 border-brand-gold-400/50 shadow-md">
                                    <img src={storyPicBase64} className="h-full w-full object-cover" alt="Student Portrait" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                                  </div>
                                )}
                                <div className="text-[11px] font-bold text-white uppercase tracking-wider">Student Portrait</div>
                                <div className="text-[10px] text-brand-gold-400 truncate max-w-full italic px-2 font-semibold">
                                  {storyPicFileName}
                                </div>
                                <div className="flex items-center justify-center gap-2 mt-0.5">
                                  <span className="text-[9px] text-slate-400 font-normal hover:text-white">(Click to replace)</span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      setStoryPicBase64(null);
                                      setStoryPicFileName("");
                                      setStoryPicRawSize(null);
                                      setStoryPicCompSize(null);
                                    }}
                                    className="text-[9px] text-rose-400 hover:text-rose-300 font-bold underline cursor-pointer"
                                  >
                                    Remove
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <>
                                <Upload className="h-5 w-5 text-brand-gold-400 mx-auto" />
                                <div className="text-[11px] font-bold text-white uppercase tracking-wider">Student Portrait</div>
                                <div className="text-[10px] text-brand-gold-400 truncate max-w-full italic px-2 font-semibold">
                                  Browse/Upload Photo
                                </div>
                              </>
                            )}
                            
                            {storyPicRawSize !== null ? (
                              <div className="text-[9px] text-slate-400 space-y-0.5 mt-2 font-mono bg-slate-900/60 p-1.5 rounded border border-slate-800/50">
                                <div className="flex justify-between px-1">
                                  <span>Original Size:</span>
                                  <span className={`font-bold ${!isPicSizeOk ? "text-rose-400" : "text-white"}`}>
                                    {(storyPicRawSize / 1024).toFixed(1)} KB
                                  </span>
                                </div>
                                {storyPicCompSize !== null && (
                                  <div className="flex justify-between px-1 text-emerald-450 border-t border-slate-800/30 mt-0.5 pt-0.5">
                                    <span>Compressed:</span>
                                    <span className="font-bold">{(storyPicCompSize / 1024).toFixed(1)} KB</span>
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div className="text-[8.5px] text-slate-500 mt-2 font-mono">
                                Limit: 15 MB | Recommended: &lt; 2 MB
                              </div>
                            )}
                          </label>
                          {!isPicSizeOk && (
                            <span className="text-[8px] text-rose-400 uppercase font-bold tracking-wider mt-1 block">
                              ⚠️ File exceeds 15MB size limit!
                            </span>
                          )}
                        </div>

                        {/* Visa Stamp Image */}
                        <div className={`border border-dashed p-4 rounded-xl text-center relative overflow-hidden transition bg-slate-955 flex flex-col justify-between min-h-[125px] ${
                          !isStampSizeOk ? "border-rose-500/70 bg-rose-500/5" : "border-slate-800/80 hover:border-brand-gold-500/30"
                        }`}>
                          <input
                            key={storyStampFileName || "empty"}
                            type="file"
                            id="story-stamp-upload"
                            accept="image/*,application/pdf"
                            onChange={(e) => handleStoryFileChange(e, "stamp")}
                            className="hidden"
                          />
                          <label htmlFor="story-stamp-upload" className="cursor-pointer space-y-1 block h-full">
                            {storyStampBase64 ? (
                              <div className="space-y-1.5">
                                {storyStampBase64.startsWith("data:application/pdf") ? (
                                  <div className="mx-auto h-12 w-12 rounded-lg bg-indigo-950/50 border border-emerald-500/30 flex items-center justify-center">
                                    <FileText className="h-6 w-6 text-emerald-450 animate-pulse" />
                                  </div>
                                ) : (
                                  <div className="mx-auto h-12 w-16 rounded-lg overflow-hidden border border-emerald-500/40 shadow-md">
                                    <img src={storyStampBase64} className="h-full w-full object-contain bg-slate-900" alt="Visa Stamp" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                                  </div>
                                )}
                                <div className="text-[11px] font-bold text-white uppercase tracking-wider">Visa Approved Stamp</div>
                                <div className="text-[10px] text-emerald-400 truncate max-w-full italic px-2 font-semibold">
                                  {storyStampFileName}
                                </div>
                                <div className="flex items-center justify-center gap-2 mt-0.5">
                                  <span className="text-[9px] text-slate-400 font-normal hover:text-white">(Click to replace)</span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      setStoryStampBase64(null);
                                      setStoryStampFileName("");
                                      setStoryStampRawSize(null);
                                      setStoryStampCompSize(null);
                                    }}
                                    className="text-[9px] text-rose-400 hover:text-rose-300 font-bold underline cursor-pointer"
                                  >
                                    Remove
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <>
                                <Image className="h-5 w-5 text-emerald-450 mx-auto" />
                                <div className="text-[11px] font-bold text-white uppercase tracking-wider">Visa Approved Stamp</div>
                                <div className="text-[10px] text-emerald-400 truncate max-w-full italic px-2 font-semibold">
                                  Browse/Upload Visa
                                </div>
                              </>
                            )}
                            
                            {storyStampRawSize !== null ? (
                              <div className="text-[9px] text-slate-400 space-y-0.5 mt-2 font-mono bg-slate-900/60 p-1.5 rounded border border-slate-800/50">
                                <div className="flex justify-between px-1">
                                  <span>Original Size:</span>
                                  <span className={`font-bold ${!isStampSizeOk ? "text-rose-400" : "text-white"}`}>
                                    {(storyStampRawSize / 1024).toFixed(1)} KB
                                  </span>
                                </div>
                                {storyStampCompSize !== null && (
                                  <div className="flex justify-between px-1 text-emerald-450 border-t border-slate-800/30 mt-0.5 pt-0.5">
                                    <span>Compressed:</span>
                                    <span className="font-bold">{(storyStampCompSize / 1024).toFixed(1)} KB</span>
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div className="text-[8.5px] text-slate-500 mt-2 font-mono">
                                Limit: 5 MB | Max Recommended: 2 MB
                              </div>
                            )}
                          </label>
                          {!isStampSizeOk && (
                            <span className="text-[8px] text-rose-400 uppercase font-bold tracking-wider mt-1 block">
                              ⚠️ File exceeds 5MB size limit!
                            </span>
                          )}
                        </div>
                      </div>

                      {editingStoryId ? (
                        <div className="flex gap-3">
                          <button
                            type="button"
                            onClick={handleCancelEditStory}
                            className="flex-1 py-3 bg-slate-800 hover:bg-slate-705 text-slate-200 rounded-xl font-sans font-extrabold text-xs uppercase tracking-wider transition-all active:scale-95 flex items-center justify-center gap-2 cursor-pointer border border-slate-700"
                          >
                            <X className="h-4 w-4" />
                            Cancel Edit
                          </button>
                          <button
                            type="submit"
                            className="flex-[2] py-3 bg-brand-gold-500 hover:bg-brand-gold-400 text-slate-950 rounded-xl font-sans font-extrabold text-xs uppercase tracking-wider shadow-lg hover:shadow-brand-gold-500/10 transition-all active:scale-95 flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <CheckCircle2 className="h-4 w-4" />
                            Update Profile
                          </button>
                        </div>
                      ) : (
                        <button
                          type="submit"
                          className="w-full py-3 bg-brand-gold-500 hover:bg-brand-gold-400 text-slate-950 rounded-xl font-sans font-extrabold text-xs uppercase tracking-wider shadow-lg hover:shadow-brand-gold-500/10 transition-all active:scale-95 flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          Compile and Release Live Story
                        </button>
                      )}
                    </form>
                  </div>

                  {/* Right Column: List of existing stories with mask preview and deletion */}
                  <div className="bg-slate-900 border border-slate-800 p-6 rounded-xl space-y-4 max-h-[700px] overflow-y-auto">
                    <h3 className="font-display font-bold text-sm text-white uppercase tracking-wider border-b border-slate-800 pb-3 flex items-center justify-between">
                      <div className="flex flex-col text-left">
                        <span>Live Success Registries ({activeStories.length})</span>
                        <span className="text-[9px] text-slate-500 font-mono font-normal tracking-normal normal-case mt-0.5">Real-time Cloud Sync</span>
                      </div>
                      <button
                        type="button"
                        onClick={handleResetSuccessStories}
                        className="text-[10px] text-slate-400 hover:text-rose-400 font-semibold uppercase px-2.5 py-1 bg-slate-950 hover:bg-slate-850 rounded border border-slate-800 hover:border-slate-700 transition cursor-pointer"
                        title="Restore entire database to system templates"
                      >
                        Reset Defaults
                      </button>
                    </h3>

                    {/* Cloud status and Manual publish synchronizer */}
                    <div className="bg-slate-950/80 border border-slate-850/60 p-3.5 rounded-xl flex items-center justify-between gap-3 text-xs">
                      <div className="space-y-0.5 text-left">
                        <span className="text-[9px] text-slate-400 block uppercase font-mono tracking-wider">Data Pipeline</span>
                        <span className="text-[11px] text-white block font-medium">
                          {isSandboxMode 
                            ? "💾 Local Cache (Offline Sync)" 
                            : "🚀 Active Database & Live Broadcast"}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={handleSyncLocalToDatabase}
                        className="px-3 py-1.5 rounded-lg font-bold font-sans text-[10px] uppercase tracking-wider transition cursor-pointer flex items-center gap-1.5 bg-brand-gold-400 hover:bg-brand-gold-500 text-slate-950 shadow hover:shadow-brand-gold-550/10"
                        title="Synchronize all local success stories straight to production database and broadcast live to all visitors"
                      >
                        <RefreshCw className="h-3 w-3 shrink-0" />
                        <span>Force Sync Live</span>
                      </button>
                    </div>

                    {activeStories.length === 0 ? (
                      <div className="py-12 text-center text-xs text-slate-500 italic">
                        No success records found. Build one using the compiler form.
                      </div>
                    ) : (
                      <div className="space-y-3.5">
                        {activeStories.map((story) => (
                          <div
                            key={story.id}
                            className={`bg-slate-955 border p-4 rounded-xl flex items-center justify-between gap-4 text-xs transition ${
                              editingStoryId === story.id
                                ? "border-brand-gold-400 bg-slate-905"
                                : "border-slate-800/60 hover:border-slate-800"
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              {story.clientPic && story.clientPic.startsWith("data:application/pdf") ? (
                                <div className="h-10 w-10 rounded-lg bg-indigo-950/40 border border-slate-800 flex items-center justify-center shrink-0">
                                  <FileText className="h-5 w-5 text-indigo-400" />
                                </div>
                              ) : story.clientPic ? (
                                <img
                                  src={story.clientPic}
                                  alt={story.name}
                                  className="h-10 w-10 rounded-lg object-cover border border-slate-800 shrink-0"
                                  loading="lazy"
                                  decoding="async"
                                  referrerPolicy="no-referrer"
                                />
                              ) : (
                                <div className="h-10 w-10 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center text-white font-bold text-xs shrink-0 select-none">
                                  {story.name ? story.name.charAt(0).toUpperCase() : "U"}
                                </div>
                              )}
                              <div className="min-w-0">
                                <span className="font-bold text-white text-xs block truncate">{story.name}</span>
                                <span className="text-[10px] text-brand-gold-400 font-semibold block">
                                  {story.city} ✈️ {story.stream}
                                  {story.visaGrantDate && <span className="text-emerald-450 font-medium ml-1.5 font-mono text-[9px]">• Grant: {story.visaGrantDate}</span>}
                                </span>
                                <span className="text-[9px] text-slate-500 font-mono">Passport Code: {story.stampId} | Masked ID: {story.maskedName}</span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleStartEditStory(story)}
                                className={`p-2 rounded-lg border transition cursor-pointer ${
                                  editingStoryId === story.id
                                    ? "bg-brand-gold-500 text-slate-955 border-brand-gold-500 hover:bg-brand-gold-450"
                                    : "bg-slate-850 hover:bg-slate-750 text-slate-300 border-slate-750 hover:text-white"
                                }`}
                                title="Edit success profile"
                              >
                                <Edit className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteSuccessStory(story.id)}
                                className="p-2 bg-rose-950/20 hover:bg-rose-900 text-rose-450 hover:text-rose-400 rounded-lg border border-rose-950 hover:border-rose-900 transition shrink-0 cursor-pointer"
                                title="Delete success story permanently"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
              ) : activeTab === "credentials" ? (
                /* Manage Admin Credentials dashboard layout */
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                  
                  {/* Left Column: Register New Access Credentials */}
                  <div className="bg-slate-900 border border-slate-800 p-6 rounded-xl space-y-5">
                    <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                      <h3 className="font-display font-bold text-sm text-white uppercase tracking-wider flex items-center gap-2">
                        <Lock className="h-4 w-4 text-brand-gold-400" />
                        Provision Admin Account
                      </h3>
                      <span className="text-[10px] bg-emerald-500/10 text-emerald-400 px-2.5 py-0.5 rounded border border-emerald-500/20 font-mono">
                        LIVE POSTGRESQL SYNC
                      </span>
                    </div>

                    {credentialsError && (
                      <div className="rounded-lg p-3 bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                        {credentialsError}
                      </div>
                    )}

                    <form onSubmit={handleAddCredential} className="space-y-4">
                      {/* Staff Full Name */}
                      <div>
                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1.5">
                          Staff Full Name (Optional)
                        </label>
                        <input
                          type="text"
                          value={newAdminName}
                          onChange={(e) => setNewAdminName(e.target.value)}
                          placeholder="e.g. Maheen Javid"
                          className="w-full bg-slate-955 border border-slate-800/80 px-3 py-2 text-xs text-white rounded-lg focus:outline-none focus:ring-1 focus:ring-brand-gold-500 placeholder-slate-705"
                        />
                      </div>

                      {/* Email Address */}
                      <div>
                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1.5">
                          Admissions Login Email
                        </label>
                        <input
                          type="email"
                          required
                          value={newAdminEmail}
                          onChange={(e) => setNewAdminEmail(e.target.value)}
                          placeholder="e.g. consultant@unihelpconsultants.com"
                          className="w-full bg-slate-955 border border-slate-800/80 px-3 py-2 text-xs text-white rounded-lg focus:outline-none focus:ring-1 focus:ring-brand-gold-500 placeholder-slate-705"
                        />
                      </div>

                      {/* Password / Pin */}
                      <div>
                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1.5">
                          Secure Access Password (Min 6 Characters)
                        </label>
                        <input
                          type="password"
                          required
                          minLength={6}
                          value={newAdminPassword}
                          onChange={(e) => setNewAdminPassword(e.target.value)}
                          placeholder="Enter strong password (min 6 chars)"
                          className="w-full bg-slate-955 border border-slate-800/80 px-3 py-2 text-xs text-white rounded-lg focus:outline-none focus:ring-1 focus:ring-brand-gold-500 placeholder-slate-705 font-mono"
                        />
                      </div>

                      {/* Select Role */}
                      <div>
                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1.5">
                          Staff Office Assignment / Role
                        </label>
                        <select
                          value={newAdminRole}
                          onChange={(e) => setNewAdminRole(e.target.value)}
                          className="w-full bg-slate-955 border border-slate-800/80 px-3 py-2 text-xs text-white rounded-lg focus:outline-none focus:ring-1 focus:ring-brand-gold-500"
                        >
                          {ADMIN_ROLE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <button
                        type="submit"
                        disabled={credentialsSaving}
                        className="w-full py-3 bg-brand-gold-500 hover:bg-brand-gold-400 disabled:opacity-60 text-slate-950 rounded-xl font-sans font-extrabold text-xs uppercase tracking-wider transition-all active:scale-95 flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        {credentialsSaving ? "Saving to PostgreSQL..." : "Create Admin Credentials"}
                      </button>
                    </form>
                  </div>

                  {/* Right Column: Registered credentials list */}
                  <div className="bg-slate-900 border border-slate-800 p-6 rounded-xl space-y-4 max-h-[700px] overflow-y-auto">
                    <h3 className="font-display font-bold text-sm text-white uppercase tracking-wider border-b border-slate-800 pb-3 flex items-center justify-between">
                      <span>Authorized Admissions Staff ({adminCredentials.length})</span>
                      <button
                        type="button"
                        onClick={loadCredentials}
                        disabled={credentialsLoading}
                        className="text-[10px] text-brand-gold-400 hover:text-white font-mono font-medium cursor-pointer flex items-center gap-1"
                      >
                        <RefreshCw className={`h-3 w-3 ${credentialsLoading ? "animate-spin" : ""}`} />
                        Refresh
                      </button>
                    </h3>

                    <div className="space-y-3.5 animate-fadeIn">
                      {adminCredentials.length === 0 && !credentialsLoading ? (
                        <div className="text-xs text-slate-400 py-6 text-center">
                          No staff accounts loaded. Click Refresh or add your first staff account on the left.
                        </div>
                      ) : (
                        adminCredentials.map((cred) => {
                          const isPrimary = cred.email.toLowerCase() === "admin@unihelp.com";
                          const credKey = cred.id || cred.email;
                          return (
                            <div
                              key={credKey}
                              className="bg-slate-955 border border-slate-800/60 p-4 rounded-xl flex items-center justify-between gap-4 text-xs hover:border-slate-800 transition text-left"
                            >
                              <div className="min-w-0 flex-1 space-y-2">
                                {/* Header row with Email & Role Badge */}
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-bold text-white text-xs truncate">
                                    {cred.email}
                                  </span>
                                  {cred.name && (
                                    <span className="text-[10px] text-slate-400">
                                      ({cred.name})
                                    </span>
                                  )}
                                  <span className={`text-[9px] font-bold rounded-full px-2 py-0.5 border ${
                                    cred.role === "SUPER_ADMIN" || cred.role === "ADMIN"
                                      ? "bg-brand-gold-500/10 border-brand-gold-500/30 text-brand-gold-400"
                                      : "bg-slate-800 border-slate-700 text-slate-300"
                                  }`}>
                                    {formatAdminRoleLabel(cred.role)}
                                  </span>
                                </div>

                                {/* Details row for Password Reset and Creation */}
                                <div className="grid grid-cols-2 gap-2 text-[10px] text-slate-400 pt-1 border-t border-slate-900">
                                  <div className="text-left flex items-center gap-1.5 col-span-2 sm:col-span-1">
                                    <span className="text-slate-500 mr-1 block sm:inline">Password:</span>
                                    {editingCredId === credKey ? (
                                      <div className="flex items-center gap-1.5">
                                        <input
                                          type="password"
                                          placeholder="Min 6 chars"
                                          value={editingCredPassword}
                                          onChange={(e) => setEditingCredPassword(e.target.value)}
                                          className="bg-slate-900 border border-slate-700 text-white font-mono text-[10px] px-1.5 py-0.5 rounded w-28 focus:outline-none focus:border-brand-gold-500"
                                          autoFocus
                                        />
                                        <button
                                          type="button"
                                          onClick={() => handleUpdatePassword(cred, editingCredPassword)}
                                          className="text-emerald-400 hover:text-emerald-300 transition cursor-pointer"
                                          title="Save new password"
                                        >
                                          <Check className="h-3.5 w-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingCredId(null);
                                            setEditingCredPassword("");
                                          }}
                                          className="text-rose-400 hover:text-rose-300 transition cursor-pointer"
                                          title="Cancel"
                                        >
                                          <X className="h-3.5 w-3.5" />
                                        </button>
                                      </div>
                                    ) : (
                                      <div className="flex items-center gap-1.5 group">
                                        <code className="bg-slate-900 px-1.5 py-0.5 rounded font-mono text-emerald-400">
                                          ••••••••
                                        </code>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingCredId(credKey);
                                            setEditingCredPassword("");
                                          }}
                                          className="text-slate-400 hover:text-brand-gold-400 transition cursor-pointer"
                                          title="Reset password"
                                        >
                                          <Edit className="h-3 w-3" />
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                  <div className="text-right">
                                    <span className="text-slate-500 mr-1 block sm:inline">Added:</span>
                                    <span className="font-sans font-medium">
                                      {cred.createdAt ? new Date(cred.createdAt).toLocaleDateString() : "Present"}
                                    </span>
                                  </div>
                                </div>
                              </div>

                              {/* Delete Button */}
                              <button
                                type="button"
                                onClick={() => handleDeleteCredential(cred)}
                                disabled={isPrimary}
                                className={`p-2 rounded-lg border transition shrink-0 ${
                                  isPrimary
                                    ? "opacity-35 cursor-not-allowed bg-slate-900 border-slate-800 text-slate-600"
                                    : "bg-rose-950/20 hover:bg-rose-900 text-rose-450 hover:text-rose-400 border-rose-950 hover:border-rose-900 cursor-pointer"
                                }`}
                                title={isPrimary ? "System default credentials cannot be deleted" : "Remove admin login"}
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                </div>
              ) : (
                <>
                  {/* Counter Statistics Badges */}
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4 shrink-0">
                    <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 text-left">
                      <div className="text-slate-400 text-[10px] font-bold uppercase tracking-wider block">Total Proposals</div>
                      <div className="text-2xl font-extrabold text-white mt-1">{statTotal}</div>
                    </div>

                    <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 text-left relative overflow-hidden">
                      <div className="text-emerald-400 text-[10px] font-bold uppercase tracking-wider block">New Inquiries</div>
                      <div className="text-2xl font-extrabold text-white mt-1 flex items-baseline gap-1.5">
                        {statNew}
                        {statNew > 0 && <span className="h-2 w-2 rounded-full bg-emerald-400 inline-block animate-ping" />}
                      </div>
                    </div>

                    <div className="bg-slate-900 border border-slate-850 rounded-xl p-4 text-left">
                      <div className="text-blue-400 text-[10px] font-bold uppercase tracking-wider block font-sans">Contacted</div>
                      <div className="text-2xl font-extrabold text-white mt-1">{statContacted}</div>
                    </div>

                    <div className="bg-slate-900 border border-slate-850 rounded-xl p-4 text-left">
                      <div className="text-brand-gold-400 text-[10px] font-bold uppercase tracking-wider block font-sans">Resolved</div>
                      <div className="text-2xl font-extrabold text-white mt-1">{statResolved}</div>
                    </div>
                  </div>

                  {/* List Filters */}
                  <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row gap-3">
                      
                      {/* Search bar input */}
                      <div className="flex-1 relative">
                        <Search className="absolute left-3 top-3 h-4 w-4 text-slate-500" />
                        <input 
                          type="text" 
                          placeholder="Search name, phone, email descriptors..."
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          className="w-full bg-slate-950 border border-slate-850 px-9 py-2.5 text-xs text-white rounded-lg focus:outline-none focus:ring-1 focus:ring-brand-gold-500 placeholder-slate-600"
                        />
                      </div>

                      {/* Filter: Status */}
                      <div className="min-w-[120px]">
                        <select
                          value={statusFilter}
                          onChange={(e) => setStatusFilter(e.target.value)}
                          className="w-full bg-slate-950 border border-slate-850 px-3 py-2.5 text-xs text-white rounded-lg focus:outline-none"
                        >
                          <option value="ALL">All Status</option>
                          <option value="NEW">New</option>
                          <option value="CONTACTED">Contacted</option>
                          <option value="RESOLVED">Resolved</option>
                          <option value="DELETED">Discarded</option>
                        </select>
                      </div>

                      {/* Filter: Office Desk */}
                      <div className="min-w-[120px]">
                        <select
                          value={cityFilter}
                          onChange={(e) => setCityFilter(e.target.value)}
                          className="w-full bg-slate-950 border border-slate-850 px-3 py-2.5 text-xs text-white rounded-lg focus:outline-none capitalize"
                        >
                          <option value="ALL">All Offices Outlets</option>
                          {uniqueCities.filter(c => c !== "ALL").map(c => (
                            <option key={c} value={c}>{c}</option>
                          ))}
                        </select>
                      </div>

                    </div>
                  </div>

                  {/* Submissions spreadsheet-like table grid */}
                  <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden flex flex-col flex-1 min-h-[300px]">
                    {loading ? (
                      <div className="flex-1 flex flex-col items-center justify-center text-xs text-slate-400 gap-2">
                        <RefreshCw className="h-5 w-5 text-brand-gold-400 animate-spin" />
                        Student registries loading...
                      </div>
                    ) : filteredSubmissions.length === 0 ? (
                      <div className="flex-1 flex flex-col items-center justify-center text-xs text-slate-500 p-8 space-y-1.5 text-center">
                        <AlertCircle className="h-6 w-6 text-slate-600" />
                        <div>No student registration records found.</div>
                        <p className="text-[11px] text-slate-600">Try adjusting your filters or expanding search limits.</p>
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-950/45 text-slate-400 font-semibold border-b border-slate-850 select-none">
                              <th className="p-3.5">Student Details</th>
                              <th className="p-3.5">Intended Office</th>
                              <th className="p-3.5">Sought Service</th>
                              <th className="p-3.5">Submission Date</th>
                              <th className="p-3.5">Status Badge</th>
                              <th className="p-3.5 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredSubmissions.map((uni) => {
                              const isSelected = selectedInquiry?.id === uni.id;
                              return (
                                <tr 
                                  key={uni.id}
                                  className={`border-b border-slate-850/80 transition duration-150 text-slate-300 ${
                                    isSelected ? "bg-brand-gold-500/5 text-slate-50" : "hover:bg-slate-900/60"
                                  }`}
                                >
                                  <td className="p-3.5 max-w-[200px]">
                                    <div className="font-bold text-slate-50 truncate">{uni.name}</div>
                                    <div className="text-[10px] text-slate-500 truncate font-mono mt-0.5">{uni.email}</div>
                                    <div className="text-[10px] text-slate-500 truncate font-mono">{uni.phone}</div>
                                  </td>
                                  <td className="p-3.5">
                                    <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] font-mono capitalize">
                                      {uni.city} Outlets
                                    </span>
                                  </td>
                                  <td className="p-3.5">
                                    <span className="text-[11px] font-medium block truncate max-w-[150px]">
                                      {uni.service}
                                    </span>
                                  </td>
                                  <td className="p-3.5 font-mono text-[10px] text-slate-500">
                                    {new Date(uni.createdAt).toLocaleDateString(undefined, {
                                      month: "short",
                                      day: "numeric",
                                      hour: "2-digit",
                                      minute: "2-digit"
                                    })}
                                  </td>
                                  <td className="p-3.5">
                                    <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold tracking-wider inline-block text-center uppercase border ${
                                      uni.status === "NEW" 
                                        ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" 
                                        : uni.status === "CONTACTED" 
                                        ? "bg-blue-500/10 text-blue-400 border-blue-500/20"
                                        : uni.status === "RESOLVED"
                                        ? "bg-amber-500/10 text-brand-gold-400 border-brand-gold-500/20"
                                        : "bg-slate-800 text-slate-500 border-slate-800/25"
                                    }`}>
                                      {uni.status}
                                    </span>
                                  </td>
                                  <td className="p-3.5 text-right space-x-1 whitespace-nowrap">
                                    {onNavigate && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const params = new URLSearchParams();
                                          if (uni.name) params.set("name", uni.name);
                                          if (uni.email) params.set("email", uni.email);
                                          if (uni.phone) params.set("phone", uni.phone);
                                          onNavigate(`/admin/students/${encodeURIComponent(uni.id)}/vault?${params.toString()}`);
                                        }}
                                        className="p-1 px-2 rounded bg-[#1E3A8A] hover:bg-blue-800 text-white transition text-[10px] uppercase font-bold tracking-wider inline-flex items-center gap-1 cursor-pointer"
                                        title="Open Student Document Vault & Gemini AI Profile"
                                      >
                                        <FolderOpen className="h-3 w-3 text-brand-gold-400" /> Vault
                                      </button>
                                    )}
                                    <button
                                      onClick={() => handleOpenInspect(uni)}
                                      id={`inspect-btn-${uni.id}`}
                                      className="p-1 px-2 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 transition text-[10px] uppercase font-bold tracking-wider inline-flex items-center gap-1 cursor-pointer"
                                      title="Inspect submission message & records"
                                    >
                                      <Eye className="h-3 w-3" /> Inspect
                                    </button>
                                    <button
                                      onClick={() => handleDeleteInquiry(uni.id)}
                                      disabled={updatingId === uni.id}
                                      id={`delete-btn-${uni.id}`}
                                      className="p-1 px-1.5 rounded bg-rose-950/40 hover:bg-rose-900/40 text-rose-400 hover:text-rose-300 transition inline-flex items-center cursor-pointer"
                                      title="Erase listing"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              )}       </div>

            {/* Right side drawer panel: In-depth inspect sidebar */}
            {selectedInquiry && (
              <div 
                id="admin-side-inspector"
                className="w-full lg:w-[400px] bg-slate-900/95 border-t lg:border-t-0 lg:border-l border-slate-800 p-6 flex flex-col justify-between overflow-y-auto shrink-0 select-text"
              >
                <div className="space-y-6">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                    <h3 className="font-display font-extrabold text-sm text-white uppercase tracking-wider flex items-center gap-1.5">
                      <MessageSquare className="h-4 w-4 text-brand-gold-400" />
                      Inquiry Audit Detail
                    </h3>
                    <button 
                      onClick={() => setSelectedInquiry(null)}
                      className="p-1.5 rounded hover:bg-slate-800 text-slate-500 hover:text-slate-300 transition cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Profile info values */}
                  <div className="space-y-3 p-4 rounded-xl bg-slate-950/60 border border-slate-850">
                    <div>
                      <div className="text-[10px] text-slate-500">Applicant Full Name</div>
                      <div className="text-sm font-semibold text-white">{selectedInquiry.name}</div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <div className="text-[10px] text-slate-500">Intake Desk Location</div>
                        <div className="text-xs font-medium text-white">{selectedInquiry.city} Office</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Academic Option</div>
                        <div className="text-xs font-semibold text-brand-gold-400">{selectedInquiry.service}</div>
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] text-slate-500">Email Address (Click to reply)</div>
                      <a href={`mailto:${selectedInquiry.email}`} className="text-xs text-white hover:text-brand-gold-400 block break-all font-mono">
                        {selectedInquiry.email}
                      </a>
                    </div>

                    <div>
                      <div className="text-[10px] text-slate-500">Phone Network</div>
                      <div className="text-xs text-white font-mono">{selectedInquiry.phone}</div>
                    </div>
                  </div>

                  {/* Message */}
                  <div className="space-y-1.5">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block">Student Motivation & Scores Details</span>
                    <div className="bg-slate-950/70 rounded-xl p-4 text-xs text-slate-300 leading-relaxed border border-slate-850/60 whitespace-pre-wrap selection:bg-slate-800">
                      {selectedInquiry.message || <span className="text-slate-600 block italic">User left message section empty.</span>}
                    </div>
                  </div>

                  {/* Workflow transition actions */}
                  <div className="space-y-2 pt-2">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block">Update Status Status</span>
                    <div className="grid grid-cols-3 gap-1.5">
                      {["NEW", "CONTACTED", "RESOLVED"].map((st) => {
                        const isChosen = selectedInquiry.status === st;
                        return (
                          <button
                            key={st}
                            onClick={() => handleUpdateStatus(selectedInquiry.id, st as any)}
                            id={`status-select-${st}`}
                            className={`py-1.5 text-[10px] font-extrabold uppercase rounded border transition cursor-pointer ${
                              isChosen 
                                ? "bg-brand-gold-500/15 border-brand-gold-400/40 text-brand-gold-400" 
                                : "bg-slate-950 border-slate-800/80 text-slate-400 hover:text-white"
                            }`}
                          >
                            {st}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Operational Notes */}
                  <div className="space-y-2">
                    <div className="flex justify-between items-baseline">
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block">Counselor Internal Notes</span>
                      {selectedInquiry.updatedAt && (
                        <span className="text-[9px] text-slate-500 font-mono">Last updated: {new Date(selectedInquiry.updatedAt).toLocaleDateString()}</span>
                      )}
                    </div>
                    <textarea
                      rows={4}
                      value={adminNotesText}
                      onChange={(e) => setAdminNotesText(e.target.value)}
                      placeholder="Input student qualifications checked, follow-up callbacks dates, and intake status changes..."
                      className="w-full bg-slate-950 border border-slate-850 p-3 rounded-xl text-xs text-slate-300 focus:outline-none focus:ring-1 focus:ring-brand-gold-500 placeholder-slate-700"
                    />
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-800 shrink-0 space-y-2.5">
                  {onNavigate && (
                    <button
                      type="button"
                      onClick={() => {
                        const params = new URLSearchParams();
                        if (selectedInquiry.name) params.set("name", selectedInquiry.name);
                        if (selectedInquiry.email) params.set("email", selectedInquiry.email);
                        if (selectedInquiry.phone) params.set("phone", selectedInquiry.phone);
                        onNavigate(`/admin/students/${encodeURIComponent(selectedInquiry.id)}/vault?${params.toString()}`);
                      }}
                      className="w-full py-2.5 bg-[#1E3A8A] hover:bg-blue-800 border border-blue-700 text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <FolderOpen className="h-4 w-4 text-brand-gold-400" /> Open Student Document Vault
                    </button>
                  )}
                  <button
                    onClick={handleSaveNotes}
                    id="save-notes-btn"
                    className="w-full py-3 bg-slate-800 hover:bg-slate-755 hover:bg-slate-700 border border-slate-750 text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Check className="h-4 w-4" /> Save Counselor Notes
                  </button>
                </div>
              </div>
            )}

          </div>
        )}

      </div>
    </div>
  );
}
