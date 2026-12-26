(() => {
  const DEFAULT_BASE_URL = "https://api.unihelpconsultants.com";
  const BUDGET_LIMIT_BYTES = 10 * 1024 * 1024; // 10 MB standard uni-assist / portal limit

  const LANGUAGE_NAMES = {
    en: "English",
    de: "German",
    it: "Italian",
    fr: "French",
    es: "Spanish",
    nl: "Dutch",
    fi: "Finnish",
    sv: "Swedish",
    pt: "Portuguese",
  };

  const PROFILE_FIELD_LABELS = [
    ["fullName", "Full Name"],
    ["givenNames", "Given Name(s)"],
    ["surname", "Surname / Family Name"],
    ["dob", "Date of Birth"],
    ["placeOfBirth", "Place of Birth"],
    ["gender", "Gender"],
    ["nationality", "Nationality"],
    ["passportNumber", "Passport Number"],
    ["passportExpiry", "Passport Expiry"],
    ["nationalId", "National ID / CNIC"],
    ["fatherName", "Father Name"],
    ["motherName", "Mother Name"],
    ["email", "Email Address"],
    ["phone", "Phone Number"],
    ["address", "Street Address"],
    ["city", "City"],
    ["postalCode", "Postal Code"],
    ["country", "Country"],
    ["targetDegree", "Target Degree"],
    ["researchInterests", "Research Interests"],
    ["mastersDegree", "Master's / M.Phil Degree"],
    ["mastersUniversity", "Master's University"],
    ["mastersCgpa", "Master's CGPA"],
    ["bachelorDegree", "Bachelor's Degree"],
    ["bachelorUniversity", "Bachelor's University"],
    ["cgpa", "Bachelor's CGPA / Grade"],
    ["graduationYear", "Graduation Year"],
    ["bachelorDates", "Bachelor's Dates"],
    ["bachelorWebsite", "University Website"],
    ["eqfLevel", "EQF Level"],
    ["creditHours", "Credit Hours"],
    ["mainSubjects", "Main Subjects"],
    ["thesisTitle", "Thesis Title"],
    ["additionalDegrees", "Additional Degrees"],
    ["highSchool", "Intermediate / HSSC"],
    ["matricSsc", "Matric / SSC"],
    ["ieltsOverall", "IELTS / English Overall"],
    ["ieltsBands", "IELTS Bands / CEFR"],
    ["otherTestScores", "Other Test Scores (GRE/GMAT/TestDaF)"],
    ["motherTongue", "Mother Tongue"],
    ["otherLanguages", "Other Languages"],
    ["workExperience", "Work Experience"],
    ["publications", "Publications"],
    ["honoursAndAwards", "Honours & Awards"],
    ["certifications", "Certifications"],
    ["conferencesAndSeminars", "Conferences & Seminars"],
    ["volunteering", "Volunteering"],
    ["softSkills", "Soft Skills"],
    ["digitalSkills", "Digital Skills"],
    ["recommendations", "Recommendations / Referees"],
    ["otherAchievements", "Other Achievements"],
    ["aboutMe", "About Me / Summary"],
  ];

  let state = {
    apiBaseUrl: DEFAULT_BASE_URL,
    token: "",
    activeTabName: "autofill",
    students: [],
    recentStudentIds: [],
    selectedStudentId: "",
    selectedStudentDetail: null,
    lastPageContext: { pageUrl: "", pageTitle: "", programHeading: "" },
    detectedLanguage: "en",
    canUndoFrames: [],
    essayDrafts: [], // { uid, frameId, questionLabel, englishTranslation, maxLength, draftText, surroundingText }
    detectedFileSlots: [], // { uid, frameId, label, englishLabel, accept, required, attachedFileName, attachedSizeBytes, missingReason, suggestedDocType }
    activeSopTargetSlot: null, // { uid, frameId, suggestedDocType, label }
    lastBavarianGrade: "",
  };

  const els = {
    versionLabel: document.getElementById("ext-version-label"),
    updateBanner: document.getElementById("update-banner"),
    updateBannerTitle: document.getElementById("update-banner-title"),
    updateBannerText: document.getElementById("update-banner-text"),
    updateBannerLink: document.getElementById("update-banner-link"),

    tabButtons: Array.from(document.querySelectorAll(".uhc-tab")),
    tabDocsCount: document.getElementById("tab-docs-count"),
    tabAutofill: document.getElementById("tab-autofill"),
    tabDocs: document.getElementById("tab-docs"),
    tabTools: document.getElementById("tab-tools"),
    tabConnect: document.getElementById("tab-connect"),

    stickyStudentBar: document.getElementById("sticky-student-bar"),
    studentSearchInput: document.getElementById("student-search-input"),
    studentSelect: document.getElementById("student-select"),
    recentStudentsRow: document.getElementById("recent-students-row"),
    refreshStudentBtn: document.getElementById("refresh-student-btn"),
    studentMeta: document.getElementById("student-meta"),
    studentMetaSummary: document.getElementById("student-meta-summary"),
    openVaultLink: document.getElementById("open-vault-link"),

    statusBanner: document.getElementById("status-banner"),
    wizardNotice: document.getElementById("wizard-notice"),
    wizardNoticeText: document.getElementById("wizard-notice-text"),
    wizardRescanBtn: document.getElementById("wizard-rescan-btn"),
    langNotice: document.getElementById("lang-notice"),

    autofillAllBtn: document.getElementById("autofill-all-btn"),
    autofillNextBtn: document.getElementById("autofill-next-btn"),
    undoAutofillBtn: document.getElementById("undo-autofill-btn"),
    toggleLogAppBtn: document.getElementById("toggle-log-app-btn"),
    protectEditedCheckbox: document.getElementById("protect-edited-checkbox"),

    runSummary: document.getElementById("run-summary"),
    sumFields: document.getElementById("sum-fields"),
    sumFiles: document.getElementById("sum-files"),
    sumEssays: document.getElementById("sum-essays"),
    sumMissing: document.getElementById("sum-missing"),

    portalLoginsCard: document.getElementById("portal-logins-card"),
    portalLoginsCount: document.getElementById("portal-logins-count"),
    portalLoginsList: document.getElementById("portal-logins-list"),

    logAppCard: document.getElementById("log-app-card"),
    closeLogAppBtn: document.getElementById("close-log-app-btn"),
    logUniversityInput: document.getElementById("log-university-input"),
    logProgramInput: document.getElementById("log-program-input"),
    logStatusSelect: document.getElementById("log-status-select"),
    logPortalUsernameInput: document.getElementById("log-portal-username-input"),
    logPortalPasswordInput: document.getElementById("log-portal-password-input"),
    logNotesInput: document.getElementById("log-notes-input"),
    submitLogAppBtn: document.getElementById("submit-log-app-btn"),

    essayDeskCard: document.getElementById("essay-desk-card"),
    essayDeskCount: document.getElementById("essay-desk-count"),
    essayDeskList: document.getElementById("essay-desk-list"),

    sizeMeterLabel: document.getElementById("size-meter-label"),
    sizeMeterFill: document.getElementById("size-meter-fill"),
    sizeMeterHint: document.getElementById("size-meter-hint"),
    formatWarningsBox: document.getElementById("format-warnings-box"),
    attachDocsOnlyBtn: document.getElementById("attach-docs-only-btn"),
    scanSlotsOnlyBtn: document.getElementById("scan-slots-only-btn"),
    slotsCountLabel: document.getElementById("slots-count-label"),
    slotsEmptyHint: document.getElementById("slots-empty-hint"),
    fileSlotsList: document.getElementById("file-slots-list"),

    sopDraftCard: document.getElementById("sop-draft-card"),
    sopDraftTitle: document.getElementById("sop-draft-title"),
    sopDraftMeta: document.getElementById("sop-draft-meta"),
    sopFilenameInput: document.getElementById("sop-filename-input"),
    sopDraftTextarea: document.getElementById("sop-draft-textarea"),
    closeSopBtn: document.getElementById("close-sop-btn"),
    saveAttachSopPdfBtn: document.getElementById("save-attach-sop-pdf-btn"),
    downloadSopPdfBtn: document.getElementById("download-sop-pdf-btn"),
    copySopBtn: document.getElementById("copy-sop-btn"),

    bavNd: document.getElementById("bav-nd"),
    bavNmax: document.getElementById("bav-nmax"),
    bavNmin: document.getElementById("bav-nmin"),
    bavGradeOutput: document.getElementById("bav-grade-output"),
    bavGradeDesc: document.getElementById("bav-grade-desc"),
    copyBavarianBtn: document.getElementById("copy-bavarian-btn"),
    bavPresetBtns: Array.from(document.querySelectorAll(".uhc-btn-chip[data-nmax]")),

    profileFieldsCount: document.getElementById("profile-fields-count"),
    profileSearchInput: document.getElementById("profile-search-input"),
    quickCopyList: document.getElementById("quick-copy-list"),

    syncCodeInput: document.getElementById("sync-code-input"),
    applySyncCodeBtn: document.getElementById("apply-sync-code-btn"),
    apiBaseUrl: document.getElementById("api-base-url"),
    apiToken: document.getElementById("api-token"),
    saveConnectBtn: document.getElementById("save-connect-btn"),
  };

  // ==========================================
  // UTILITIES
  // ==========================================
  function getCurrentManifestVersion() {
    try {
      return chrome.runtime.getManifest().version || "2.0.0";
    } catch {
      return "2.0.0";
    }
  }

  function compareSemver(a, b) {
    const pa = String(a || "0").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
    const pb = String(b || "0").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const na = pa[i] || 0;
      const nb = pb[i] || 0;
      if (na > nb) return 1;
      if (na < nb) return -1;
    }
    return 0;
  }

  function formatMB(bytes) {
    const mb = (Number(bytes) || 0) / (1024 * 1024);
    return `${mb.toFixed(2)} MB`;
  }

  function getAdminWebBaseUrl() {
    const base = (state.apiBaseUrl || DEFAULT_BASE_URL).replace(/\/$/, "");
    if (/^https:\/\/api\.unihelpconsultants\.com$/i.test(base)) {
      return "https://unihelpconsultants.com";
    }
    return base;
  }

  function showBanner(type, message) {
    if (!message) {
      els.statusBanner.classList.add("hidden");
      return;
    }
    els.statusBanner.className = `uhc-banner ${type}`;
    els.statusBanner.textContent = message;
  }

  function switchTab(tabName) {
    state.activeTabName = tabName;
    for (const btn of els.tabButtons) {
      btn.classList.toggle("active", btn.dataset.tab === tabName);
    }
    els.tabAutofill.classList.toggle("hidden", tabName !== "autofill");
    els.tabDocs.classList.toggle("hidden", tabName !== "docs");
    els.tabTools.classList.toggle("hidden", tabName !== "tools");
    els.tabConnect.classList.toggle("hidden", tabName !== "connect");
    els.stickyStudentBar.classList.toggle("hidden", tabName === "connect");
    if (tabName === "autofill") {
      renderSavedPortalLogins();
    }
  }

  function checkForExtensionUpdate(latestVersion) {
    const current = getCurrentManifestVersion();
    els.versionLabel.textContent = `v${current}`;
    if (latestVersion && compareSemver(latestVersion, current) > 0) {
      els.updateBannerTitle.textContent = `Update available: v${latestVersion}`;
      els.updateBannerText.textContent = `Running v${current}. Download the latest zip from Admin Settings.`;
      els.updateBannerLink.href = `${getAdminWebBaseUrl()}/admin/extension-settings`;
      els.updateBanner.classList.remove("hidden");
    } else {
      els.updateBanner.classList.add("hidden");
    }
  }

  async function apiFetch(path, options = {}) {
    const base = state.apiBaseUrl.replace(/\/$/, "");
    const headers = {
      Authorization: `Bearer ${state.token}`,
      ...(options.headers || {}),
    };
    const resp = await fetch(`${base}${path}`, { ...options, headers });
    if (!resp.ok) {
      let msg = `Request failed (HTTP ${resp.status})`;
      try {
        const errJson = await resp.json();
        msg = errJson?.error?.message || errJson?.message || msg;
      } catch {}
      throw new Error(msg);
    }
    return resp;
  }

  // ==========================================
  // MULTI-FRAME CONTENT SCRIPT ORCHESTRATION
  // ==========================================
  async function getActiveTab() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tabs || tabs.length === 0 || !tabs[0].id) {
      throw new Error("No active browser tab found.");
    }
    return tabs[0];
  }

  async function ensureContentScriptsInjected(tabId) {
    try {
      const check = await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: () => Boolean(window.__unihelpContentApi),
      });
      const missingFrames = check.filter((r) => !r.result).map((r) => r.frameId);
      if (missingFrames.length > 0) {
        await chrome.scripting.executeScript({
          target: { tabId, frameIds: missingFrames },
          files: ["content.js"],
        });
      }
    } catch {
      // Fallback: inject into main frame if cross-origin subframes restrict scripting
      try {
        await chrome.scripting.executeScript({
          target: { tabId },
          files: ["content.js"],
        });
      } catch {}
    }
  }

  async function callAllFrames(tabId, action, payload) {
    await ensureContentScriptsInjected(tabId);
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: (act, arg) => {
        if (window.__unihelpContentApi && typeof window.__unihelpContentApi[act] === "function") {
          return window.__unihelpContentApi[act](arg);
        }
        return null;
      },
      args: [action, payload || {}],
    });
    return (results || []).filter((r) => r && r.result);
  }

  async function callSingleFrame(tabId, frameId, action, payload) {
    const target = typeof frameId === "number" ? { tabId, frameIds: [frameId] } : { tabId };
    const results = await chrome.scripting.executeScript({
      target,
      func: (act, arg) => {
        if (window.__unihelpContentApi && typeof window.__unihelpContentApi[act] === "function") {
          return window.__unihelpContentApi[act](arg);
        }
        return null;
      },
      args: [action, payload || {}],
    });
    return results?.[0]?.result || null;
  }

  // ==========================================
  // STUDENT LOADING, SEARCH & RECENT PICKS
  // ==========================================
  async function loadStudents() {
    if (!state.token) {
      switchTab("connect");
      return;
    }
    showBanner("info", "Syncing students from UniHelp Vault...");
    try {
      const resp = await apiFetch("/api/extension/students");
      const json = await resp.json();
      state.students = Array.isArray(json.students) ? json.students : [];
      checkForExtensionUpdate(json.latestExtensionVersion || null);

      renderStudentOptions();
      renderRecentStudents();
      showBanner("success", `Synced ${state.students.length} student vault profile(s).`);
      if (state.selectedStudentId && state.students.some((s) => s.id === state.selectedStudentId)) {
        await fetchStudentDetail(state.selectedStudentId, true);
      }
    } catch (err) {
      showBanner("error", err.message || "Could not load students. Check API Base URL and Bearer token.");
    }
  }

  function renderStudentOptions() {
    const query = (els.studentSearchInput.value || "").trim().toLowerCase();
    const filtered = query
      ? state.students.filter((st) => {
          const hay = `${st.fullName || ""} ${st.email || ""} ${st.passportNumber || ""} ${st.studentId || ""}`.toLowerCase();
          return hay.includes(query);
        })
      : state.students;

    els.studentSelect.textContent = "";
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent =
      filtered.length > 0
        ? `Select student (${filtered.length})...`
        : state.students.length > 0
        ? "No students match search"
        : "No student vaults found";
    els.studentSelect.appendChild(placeholder);

    for (const st of filtered) {
      const opt = document.createElement("option");
      opt.value = st.id;
      const totalCore =
        st.readiness?.applicableCount ?? st.readiness?.totalCore ?? st.readiness?.totalSlots ?? 10;
      const ready = st.readiness ? `${st.readiness.readyCount}/${totalCore} core` : `${st.docCount} files`;
      opt.textContent = `${st.fullName} · ${ready}`;
      els.studentSelect.appendChild(opt);
    }

    if (state.selectedStudentId && filtered.some((s) => s.id === state.selectedStudentId)) {
      els.studentSelect.value = state.selectedStudentId;
    }
  }

  function renderRecentStudents() {
    const recent = state.recentStudentIds
      .map((id) => state.students.find((s) => s.id === id))
      .filter(Boolean)
      .slice(0, 3);

    els.recentStudentsRow.textContent = "";
    if (recent.length === 0) {
      els.recentStudentsRow.classList.add("hidden");
      return;
    }
    els.recentStudentsRow.classList.remove("hidden");

    for (const st of recent) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "uhc-btn-chip";
      btn.textContent = st.fullName.split(" ").slice(0, 2).join(" ");
      btn.title = `Switch to ${st.fullName}`;
      btn.addEventListener("click", async () => {
        await selectStudent(st.id);
      });
      els.recentStudentsRow.appendChild(btn);
    }
  }

  async function selectStudent(studentId) {
    state.selectedStudentId = studentId;
    els.studentSelect.value = studentId;
    if (studentId) {
      state.recentStudentIds = [studentId, ...state.recentStudentIds.filter((id) => id !== studentId)].slice(0, 4);
    }
    await chrome.storage.local.set({
      selectedStudentId: state.selectedStudentId,
      recentStudentIds: state.recentStudentIds,
    });
    renderRecentStudents();
    await fetchStudentDetail(state.selectedStudentId, true);
  }

  async function fetchStudentDetail(studentId, silent = false) {
    if (!studentId) {
      state.selectedStudentDetail = null;
      els.studentMeta.classList.add("hidden");
      renderQuickCopyProfile();
      renderSavedPortalLogins();
      return null;
    }
    if (!silent) {
      showBanner("info", "Refreshing student vault profile & files...");
    }
    els.refreshStudentBtn.disabled = true;
    try {
      const resp = await apiFetch(`/api/extension/students/${encodeURIComponent(studentId)}`);
      const detail = await resp.json();
      state.selectedStudentDetail = detail;

      const docCount = (detail.documents || []).length;
      const totalCore =
        detail.readiness?.applicableCount ??
        detail.readiness?.totalCore ??
        detail.readiness?.totalSlots ??
        10;
      const coreText = detail.readiness
        ? `${detail.readiness.readyCount}/${totalCore} core`
        : `${docCount} files`;
      const statusText = detail.status === "verified" ? "Verified" : "Draft";
      els.studentMetaSummary.textContent = `${coreText} · ${docCount} files · ${statusText}`;
      els.openVaultLink.href = `${getAdminWebBaseUrl()}/admin/students/${encodeURIComponent(
        detail.studentId || detail.id
      )}/vault`;
      els.studentMeta.classList.remove("hidden");

      prefillBavarianFromProfile(detail.extractedJson);
      renderQuickCopyProfile();
      renderFileSlots();
      renderSavedPortalLogins();

      if (!silent) {
        showBanner("success", `Refreshed ${detail.fullName}: ${docCount} document(s) ready in Vault.`);
      }
      return detail;
    } catch (err) {
      showBanner("error", err.message || "Failed to refresh student profile.");
      return null;
    } finally {
      els.refreshStudentBtn.disabled = false;
    }
  }

  // ==========================================
  // SAVED PORTAL LOGINS (1-CLICK LOGIN AUTOFILL)
  // ==========================================
  function sanitizeHttpUrl(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return "";
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
      const parsed = new URL(withProto);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.href;
      }
      return "";
    } catch {
      return "";
    }
  }

  function extractHostname(raw) {
    const safe = sanitizeHttpUrl(raw);
    if (!safe) return "";
    try {
      return new URL(safe).hostname.replace(/^www\./i, "").toLowerCase();
    } catch {
      return "";
    }
  }

  function hostsMatch(hostA, hostB) {
    if (!hostA || !hostB) return false;
    if (hostA === hostB) return true;
    const partsA = hostA.split(".");
    const partsB = hostB.split(".");
    if (partsA.length >= 2 && partsB.length >= 2) {
      const rootA = partsA.slice(-2).join(".");
      const rootB = partsB.slice(-2).join(".");
      return rootA === rootB;
    }
    return false;
  }

  async function renderSavedPortalLogins() {
    if (!els.portalLoginsCard || !els.portalLoginsList) return;
    const detail = state.selectedStudentDetail;
    const allLogs = Array.isArray(detail?.applicationLogs) ? detail.applicationLogs : [];
    const portalApps = allLogs.filter(
      (app) => Boolean((app.portalPassword && String(app.portalPassword).trim()) || (app.portalUsername && String(app.portalUsername).trim()) || (app.portalUrl && String(app.portalUrl).trim()))
    );

    els.portalLoginsList.textContent = "";
    if (portalApps.length === 0) {
      els.portalLoginsCard.classList.add("hidden");
      return;
    }

    let activeHost = "";
    try {
      const tab = await getActiveTab();
      activeHost = extractHostname(tab?.url || "");
    } catch {}

    const studentEmail = String(detail?.extractedJson?.email || detail?.email || "").trim();

    const decorated = portalApps.map((app) => {
      const appHost = extractHostname(app.portalUrl || "");
      const matched = Boolean(activeHost && appHost && hostsMatch(activeHost, appHost));
      const hasPassword = Boolean(app.portalPassword && String(app.portalPassword).length > 0);
      return { app, appHost, matched, hasPassword };
    });

    decorated.sort((a, b) => {
      if (a.matched !== b.matched) return a.matched ? -1 : 1;
      if (a.hasPassword !== b.hasPassword) return a.hasPassword ? -1 : 1;
      return 0;
    });

    els.portalLoginsCount.textContent = `${decorated.length} saved`;
    els.portalLoginsCard.classList.remove("hidden");

    for (const item of decorated) {
      const { app, appHost, matched, hasPassword } = item;
      const loginEmail = String(app.portalUsername || studentEmail || "").trim();
      const safeUrl = sanitizeHttpUrl(app.portalUrl || "");

      const card = document.createElement("div");
      card.className = `uhc-portal-login-item${matched ? " matched" : ""}`;

      const head = document.createElement("div");
      head.className = "uhc-portal-head";

      const titleWrap = document.createElement("div");
      const titleEl = document.createElement("div");
      titleEl.className = "uhc-portal-title";
      titleEl.textContent = app.university || "University Portal";
      titleWrap.appendChild(titleEl);

      if (app.program) {
        const progEl = document.createElement("div");
        progEl.className = "uhc-portal-program";
        progEl.textContent = app.program;
        titleWrap.appendChild(progEl);
      }
      head.appendChild(titleWrap);

      if (matched) {
        const badge = document.createElement("span");
        badge.className = "uhc-portal-match-badge";
        badge.textContent = "This site";
        head.appendChild(badge);
      }
      card.appendChild(head);

      const meta = document.createElement("div");
      meta.className = "uhc-portal-meta";
      if (loginEmail) {
        const loginSpan = document.createElement("span");
        loginSpan.textContent = loginEmail;
        meta.appendChild(loginSpan);
      } else if (appHost) {
        const hostSpan = document.createElement("span");
        hostSpan.textContent = appHost;
        meta.appendChild(hostSpan);
      }
      if (hasPassword) {
        const pwTag = document.createElement("span");
        pwTag.className = "uhc-portal-pw-tag";
        pwTag.textContent = "Password saved";
        meta.appendChild(pwTag);
      }
      card.appendChild(meta);

      const actions = document.createElement("div");
      actions.className = "uhc-portal-actions";

      if (hasPassword || loginEmail) {
        const fillBtn = document.createElement("button");
        fillBtn.type = "button";
        fillBtn.className = "uhc-btn-sm-navy";
        fillBtn.textContent = hasPassword ? "Auto-Fill Login" : "Fill Email";
        fillBtn.addEventListener("click", async () => {
          fillBtn.disabled = true;
          try {
            const tab = await getActiveTab();
            if (!tab?.id) throw new Error("No active browser tab found.");
            const frameResults = await callAllFrames(tab.id, "fillPortalCredentials", {
              username: loginEmail,
              password: hasPassword ? String(app.portalPassword) : "",
            });
            const anyUser = frameResults.some((r) => r.result?.filledUsername);
            const anyPass = frameResults.some((r) => r.result?.filledPassword);
            if (anyUser && anyPass) {
              showBanner("success", `Filled login & password for ${app.university || "portal"}. Review and click Sign In.`);
            } else if (anyPass) {
              showBanner("success", `Filled password for ${app.university || "portal"}.`);
            } else if (anyUser) {
              showBanner("info", `Filled login email (${loginEmail}). No password box visible yet on this step.`);
            } else {
              showBanner("info", "No visible login or password box found on this tab. Open the portal login screen first.");
            }
          } catch (err) {
            showBanner("error", err?.message || "Could not fill login on this page.");
          } finally {
            fillBtn.disabled = false;
          }
        });
        actions.appendChild(fillBtn);
      }

      if (hasPassword) {
        const copyPassBtn = document.createElement("button");
        copyPassBtn.type = "button";
        copyPassBtn.className = "uhc-btn-sm-outline";
        copyPassBtn.textContent = "Copy Pass";
        copyPassBtn.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(String(app.portalPassword));
            showBanner("success", `Copied saved password for ${app.university || "portal"}.`);
          } catch {
            showBanner("error", "Could not copy password to clipboard.");
          }
        });
        actions.appendChild(copyPassBtn);
      }

      if (safeUrl) {
        const openLink = document.createElement("a");
        openLink.className = "uhc-btn-sm-outline";
        openLink.href = safeUrl;
        openLink.target = "_blank";
        openLink.rel = "noopener noreferrer";
        openLink.textContent = "Open";
        actions.appendChild(openLink);
      }

      card.appendChild(actions);
      els.portalLoginsList.appendChild(card);
    }
  }

  // ==========================================
  // BAVARIAN GPA CALCULATOR & QUICK-COPY PROFILE
  // ==========================================
  function parseFirstGradeNumber(raw) {
    if (!raw) return null;
    const match = String(raw).match(/(\d+(?:\.\d+)?)/);
    if (!match) return null;
    const num = parseFloat(match[1]);
    return Number.isFinite(num) ? num : null;
  }

  function prefillBavarianFromProfile(extracted) {
    if (!extracted) return;
    const rawCgpa = extracted.mastersCgpa || extracted.cgpa || "";
    const nd = parseFirstGradeNumber(rawCgpa);
    if (nd === null) return;
    els.bavNd.value = String(nd);
    if (nd > 4.5 && nd <= 100) {
      els.bavNmax.value = "100";
      els.bavNmin.value = "50";
    } else if (nd <= 4.0) {
      els.bavNmax.value = "4.0";
      els.bavNmin.value = "2.0";
    }
    recomputeBavarian();
  }

  function recomputeBavarian() {
    const nd = parseFloat(els.bavNd.value);
    const nmax = parseFloat(els.bavNmax.value);
    const nmin = parseFloat(els.bavNmin.value);
    if (!Number.isFinite(nd) || !Number.isFinite(nmax) || !Number.isFinite(nmin) || nmax <= nmin) {
      state.lastBavarianGrade = "";
      els.bavGradeOutput.textContent = "—";
      els.bavGradeDesc.textContent = "Enter valid Nd, Nmax (> Nmin), and Nmin";
      return;
    }
    let raw = 1 + 3 * ((nmax - nd) / (nmax - nmin));
    if (raw < 1.0) raw = 1.0;
    const formatted = raw.toFixed(2);
    state.lastBavarianGrade = formatted;
    els.bavGradeOutput.textContent = formatted;

    let label = "Nicht ausreichend (> 4.0)";
    if (raw <= 1.5) label = "Sehr gut (Very Good)";
    else if (raw <= 2.5) label = "Gut (Good)";
    else if (raw <= 3.5) label = "Befriedigend (Satisfactory)";
    else if (raw <= 4.0) label = "Ausreichend (Sufficient)";
    els.bavGradeDesc.textContent = label;
  }

  function renderQuickCopyProfile() {
    const extracted = state.selectedStudentDetail?.extractedJson;
    els.quickCopyList.textContent = "";
    if (!extracted) {
      els.profileFieldsCount.textContent = "0 fields";
      const p = document.createElement("p");
      p.className = "uhc-muted";
      p.textContent = "Select a student to view and copy any field in 1 click.";
      els.quickCopyList.appendChild(p);
      return;
    }

    const q = (els.profileSearchInput.value || "").trim().toLowerCase();
    const entries = [];
    for (const [key, label] of PROFILE_FIELD_LABELS) {
      const val = String(extracted[key] || "").trim();
      if (!val) continue;
      if (q && !label.toLowerCase().includes(q) && !val.toLowerCase().includes(q) && !key.toLowerCase().includes(q)) {
        continue;
      }
      entries.push({ key, label, val });
    }

    els.profileFieldsCount.textContent = `${entries.length} fields`;
    if (entries.length === 0) {
      const p = document.createElement("p");
      p.className = "uhc-muted";
      p.textContent = "No matching non-empty fields found.";
      els.quickCopyList.appendChild(p);
      return;
    }

    for (const item of entries) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "uhc-copy-row";

      const k = document.createElement("span");
      k.className = "uhc-copy-key";
      k.textContent = item.label;

      const v = document.createElement("span");
      v.className = "uhc-copy-val";
      v.textContent = item.val.length > 160 ? `${item.val.slice(0, 157)}...` : item.val;

      row.appendChild(k);
      row.appendChild(v);

      row.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(item.val);
          k.textContent = `${item.label} — Copied`;
          setTimeout(() => {
            k.textContent = item.label;
          }, 1400);
        } catch {
          showBanner("error", "Clipboard access blocked.");
        }
      });

      els.quickCopyList.appendChild(row);
    }
  }

  // ==========================================
  // ESSAY REVIEW DESK (OPEN-ENDED PROMPTS + RIGHT-CLICK)
  // ==========================================
  function renderEssayDesk() {
    els.essayDeskList.textContent = "";
    if (state.essayDrafts.length === 0) {
      els.essayDeskCard.classList.add("hidden");
      return;
    }

    els.essayDeskCount.textContent = `${state.essayDrafts.length} ready`;
    els.essayDeskCard.classList.remove("hidden");

    for (const draft of state.essayDrafts) {
      const card = document.createElement("div");
      card.className = "uhc-essay-item";

      const title = document.createElement("div");
      title.className = "uhc-essay-title";
      title.textContent = draft.questionLabel || "Open-Ended Portal Question";
      card.appendChild(title);

      if (draft.englishTranslation) {
        const trans = document.createElement("div");
        trans.className = "uhc-essay-trans";
        trans.textContent = `EN: ${draft.englishTranslation}`;
        card.appendChild(trans);
      }

      const ta = document.createElement("textarea");
      ta.className = "uhc-textarea";
      ta.rows = 5;
      ta.value = draft.draftText || "";

      const counter = document.createElement("div");
      counter.className = "uhc-essay-counter";

      function updateCounter() {
        draft.draftText = ta.value;
        const chars = ta.value.length;
        const words = ta.value.trim() ? ta.value.trim().split(/\s+/).length : 0;
        const maxPart = draft.maxLength ? ` / ${draft.maxLength}` : "";
        counter.textContent = `${chars}${maxPart} chars · ${words} words`;
        const over = Boolean(draft.maxLength && chars > draft.maxLength);
        counter.classList.toggle("over", over);
      }
      ta.addEventListener("input", updateCounter);
      updateCounter();

      card.appendChild(ta);
      card.appendChild(counter);

      // Rewrite mode buttons
      const rewriteRow = document.createElement("div");
      rewriteRow.className = "uhc-rewrite-row";
      const modes = [
        { key: "shorten", label: "Shorten" },
        { key: "formal", label: "More Formal" },
        { key: "research", label: "Research Focus" },
        { key: "regenerate", label: "Regenerate" },
      ];
      for (const m of modes) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "uhc-btn-chip";
        btn.textContent = m.label;
        btn.addEventListener("click", async () => {
          await rewriteEssayItem(draft, m.key, ta, updateCounter, btn);
        });
        rewriteRow.appendChild(btn);
      }
      card.appendChild(rewriteRow);

      // Insert Into Page & Copy buttons
      const actionRow = document.createElement("div");
      actionRow.className = "uhc-row-gap";

      const insertBtn = document.createElement("button");
      insertBtn.type = "button";
      insertBtn.className = "uhc-btn-primary uhc-flex-1";
      insertBtn.textContent = "Insert Into Page";
      insertBtn.addEventListener("click", async () => {
        try {
          const tab = await getActiveTab();
          const res = await callSingleFrame(tab.id, draft.frameId, "insertSingleAnswer", {
            uid: draft.uid,
            text: ta.value,
          });
          if (!res || !res.ok) {
            throw new Error(res?.error || "Target textbox is no longer visible.");
          }
          state.canUndoFrames = Array.from(new Set([...state.canUndoFrames, draft.frameId]));
          els.undoAutofillBtn.disabled = false;
          insertBtn.textContent = "Inserted ✓";
          showBanner("success", `Inserted answer into "${draft.questionLabel}".`);
          setTimeout(() => {
            insertBtn.textContent = "Insert Into Page";
          }, 1800);
        } catch (err) {
          showBanner("error", err.message || "Could not insert answer into page.");
        }
      });

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "uhc-btn-outline";
      copyBtn.textContent = "Copy";
      copyBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(ta.value);
          copyBtn.textContent = "Copied";
          setTimeout(() => {
            copyBtn.textContent = "Copy";
          }, 1200);
        } catch {}
      });

      actionRow.appendChild(insertBtn);
      actionRow.appendChild(copyBtn);
      card.appendChild(actionRow);

      els.essayDeskList.appendChild(card);
    }
  }

  async function rewriteEssayItem(draft, mode, textareaEl, updateCounterFn, triggerBtn) {
    if (!state.selectedStudentId) {
      showBanner("error", "Select a student first.");
      return;
    }
    const origLabel = triggerBtn.textContent;
    triggerBtn.disabled = true;
    triggerBtn.textContent = "Rewriting...";
    try {
      const resp = await apiFetch("/api/extension/answer-question", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentId: state.selectedStudentId,
          questionLabel: draft.questionLabel,
          surroundingText: draft.surroundingText || "",
          pageUrl: state.lastPageContext.pageUrl,
          pageTitle: state.lastPageContext.pageTitle,
          programHeading: state.lastPageContext.programHeading,
          maxLength: draft.maxLength || undefined,
          currentDraft: textareaEl.value,
          mode,
        }),
      });
      const json = await resp.json();
      textareaEl.value = json.answerText || "";
      if (json.englishTranslation && !draft.englishTranslation) {
        draft.englishTranslation = json.englishTranslation;
      }
      updateCounterFn();
      showBanner("success", `Updated draft (${mode}). Review before clicking Insert Into Page.`);
    } catch (err) {
      showBanner("error", err.message || "Failed to rewrite answer.");
    } finally {
      triggerBtn.disabled = false;
      triggerBtn.textContent = origLabel;
    }
  }

  async function handlePendingRightClickBox(boxPayload) {
    if (!boxPayload || !boxPayload.uid) return;
    await chrome.storage.local.remove("pendingGeminiBox");

    switchTab("autofill");
    if (!state.token) {
      switchTab("connect");
      showBanner("error", "Connect your counselor Bearer token first to use Ask Gemini.");
      return;
    }
    if (!state.selectedStudentId) {
      showBanner("error", "Select a student first, then right-click the textbox again.");
      return;
    }

    state.lastPageContext = {
      pageUrl: boxPayload.pageUrl || state.lastPageContext.pageUrl,
      pageTitle: boxPayload.pageTitle || state.lastPageContext.pageTitle,
      programHeading: boxPayload.programHeading || state.lastPageContext.programHeading,
    };

    showBanner("info", `Drafting tailored Gemini answer for "${boxPayload.questionLabel}"...`);
    try {
      const resp = await apiFetch("/api/extension/answer-question", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentId: state.selectedStudentId,
          questionLabel: boxPayload.questionLabel,
          surroundingText: boxPayload.surroundingText || "",
          pageUrl: boxPayload.pageUrl || "",
          pageTitle: boxPayload.pageTitle || "",
          programHeading: boxPayload.programHeading || "",
          maxLength: boxPayload.maxLength || undefined,
          currentDraft: boxPayload.currentValue || undefined,
          mode: "default",
        }),
      });
      const data = await resp.json();
      const newDraft = {
        uid: boxPayload.uid,
        frameId: typeof boxPayload.frameId === "number" ? boxPayload.frameId : 0,
        questionLabel: boxPayload.questionLabel,
        englishTranslation: data.englishTranslation || "",
        maxLength: boxPayload.maxLength || undefined,
        surroundingText: boxPayload.surroundingText || "",
        draftText: data.answerText || "",
      };

      // Replace existing draft for same uid or prepend
      state.essayDrafts = [newDraft, ...state.essayDrafts.filter((d) => d.uid !== newDraft.uid)];
      renderEssayDesk();
      showBanner("success", `Draft ready in Essay Review Desk for "${boxPayload.questionLabel}".`);
    } catch (err) {
      showBanner("error", err.message || "Failed to draft answer for right-clicked box.");
    }
  }

  // ==========================================
  // 10 MB UPLOAD BUDGET METER & FILE SLOTS TAB
  // ==========================================
  function isMimeCompatibleWithAccept(fileName, mimeType, accept) {
    if (!accept || !accept.trim()) return true;
    const tokens = accept
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (tokens.length === 0) return true;
    const lowerName = String(fileName || "").toLowerCase();
    const lowerMime = String(mimeType || "").toLowerCase();

    for (const token of tokens) {
      if (token === "*" || token === "*/*") return true;
      if (token.startsWith(".")) {
        if (lowerName.endsWith(token)) return true;
      } else if (token.endsWith("/*")) {
        const prefix = token.slice(0, -1);
        if (lowerMime.startsWith(prefix)) return true;
      } else if (lowerMime === token) {
        return true;
      }
    }
    return false;
  }

  function updateSizeBudgetMeter() {
    let totalBytes = 0;
    const warnings = [];
    for (const slot of state.detectedFileSlots) {
      if (slot.attachedFileName) {
        totalBytes += Number(slot.attachedSizeBytes || 0);
        if (slot.accept && !isMimeCompatibleWithAccept(slot.attachedFileName, slot.attachedMimeType, slot.accept)) {
          warnings.push(`"${slot.attachedFileName}" may not match slot format (${slot.accept}).`);
        }
      }
    }
    const pct = Math.min(100, (totalBytes / BUDGET_LIMIT_BYTES) * 100);
    els.sizeMeterLabel.textContent = `${formatMB(totalBytes)} / 10.00 MB`;
    els.sizeMeterFill.style.width = `${pct.toFixed(1)}%`;
    els.sizeMeterFill.classList.remove("warn", "danger");
    if (totalBytes > BUDGET_LIMIT_BYTES) {
      els.sizeMeterFill.classList.add("danger");
      els.sizeMeterHint.textContent = "Total attached size exceeds 10 MB — compress large PDFs before submitting.";
    } else if (totalBytes > 7 * 1024 * 1024) {
      els.sizeMeterFill.classList.add("warn");
      els.sizeMeterHint.textContent = "Approaching 10 MB uni-assist portal limit.";
    } else {
      els.sizeMeterHint.textContent =
        "Tracks cumulative attached files against common 10 MB limits (uni-assist & embassy portals).";
    }

    if (warnings.length > 0) {
      els.formatWarningsBox.textContent = warnings.join(" ");
      els.formatWarningsBox.classList.remove("hidden");
    } else {
      els.formatWarningsBox.classList.add("hidden");
    }
  }

  function isSopSlot(slot) {
    const docType = String(slot.suggestedDocType || "").toUpperCase();
    if (docType === "SOP") return true;
    const hay = `${slot.label || ""} ${slot.englishLabel || ""} ${slot.missingReason || ""}`.toLowerCase();
    return /sop|statement\s*of\s*purpose|motivation|lom|personal\s*statement|motivationsschreiben/.test(hay);
  }

  function renderFileSlots() {
    els.fileSlotsList.textContent = "";
    const missingCount = state.detectedFileSlots.filter((s) => !s.attachedFileName && s.suggestedDocType).length;

    if (missingCount > 0) {
      els.tabDocsCount.textContent = String(missingCount);
      els.tabDocsCount.classList.remove("hidden");
    } else {
      els.tabDocsCount.classList.add("hidden");
    }

    els.slotsCountLabel.textContent = `${state.detectedFileSlots.length} detected`;
    els.slotsEmptyHint.classList.toggle("hidden", state.detectedFileSlots.length > 0);
    updateSizeBudgetMeter();

    const vaultDocs = state.selectedStudentDetail?.documents || [];

    for (const slot of state.detectedFileSlots) {
      const card = document.createElement("div");
      const isAttached = Boolean(slot.attachedFileName);
      const isMissing = !isAttached && Boolean(slot.suggestedDocType);
      card.className = `uhc-slot-item ${isAttached ? "attached" : isMissing ? "missing" : ""}`;

      const title = document.createElement("div");
      title.className = "uhc-slot-title";
      title.textContent = slot.label || "File Upload Slot";
      card.appendChild(title);

      if (slot.englishLabel) {
        const trans = document.createElement("div");
        trans.className = "uhc-essay-trans";
        trans.textContent = `EN: ${slot.englishLabel}`;
        card.appendChild(trans);
      }

      const status = document.createElement("div");
      status.className = `uhc-slot-status ${isAttached ? "ok" : isMissing ? "miss" : ""}`;
      if (isAttached) {
        status.textContent = `Attached: ${slot.attachedFileName} (${formatMB(slot.attachedSizeBytes)})`;
      } else if (isMissing) {
        status.textContent = `Missing: ${slot.suggestedDocType}${slot.missingReason ? ` — ${slot.missingReason}` : ""}`;
      } else {
        status.textContent = slot.accept ? `Empty slot · Accepts ${slot.accept}` : "Empty slot — choose a Vault file below";
      }
      card.appendChild(status);

      // Manual Vault File Picker + Attach button
      const pickerRow = document.createElement("div");
      pickerRow.className = "uhc-row-gap";

      const sel = document.createElement("select");
      sel.className = "uhc-select uhc-select-sm uhc-flex-1";
      const defaultOpt = document.createElement("option");
      defaultOpt.value = "";
      defaultOpt.textContent = vaultDocs.length > 0 ? "Pick from Student Vault..." : "No files in Vault";
      sel.appendChild(defaultOpt);

      for (const doc of vaultDocs) {
        const opt = document.createElement("option");
        opt.value = doc.id;
        const sizeLabel =
          doc.fileSizeBytes && doc.fileSizeBytes > 0
            ? formatMB(doc.fileSizeBytes)
            : "Needs re-upload in Vault";
        opt.textContent = `[${doc.docType}] ${doc.fileName} (${sizeLabel})`;
        sel.appendChild(opt);
      }

      const attachBtn = document.createElement("button");
      attachBtn.type = "button";
      attachBtn.className = "uhc-btn-ghost";
      attachBtn.textContent = "Attach";
      attachBtn.addEventListener("click", async () => {
        const docId = sel.value;
        if (!docId) {
          showBanner("error", "Pick a document from the dropdown first.");
          return;
        }
        const doc = vaultDocs.find((d) => d.id === docId);
        if (!doc) return;
        attachBtn.disabled = true;
        attachBtn.textContent = "...";
        try {
          const base64Data = await downloadDocumentAsBase64(doc.id);
          const tab = await getActiveTab();
          const res = await callSingleFrame(tab.id, slot.frameId, "attachManualFile", {
            uid: slot.uid,
            fileName: doc.fileName,
            mimeType: doc.mimeType,
            base64Data,
          });
          if (!res || !res.ok) throw new Error(res?.error || "Could not attach file to slot.");
          slot.attachedFileName = doc.fileName;
          slot.attachedMimeType = doc.mimeType;
          slot.attachedSizeBytes = res.byteLength || doc.fileSizeBytes || 0;
          slot.missingReason = "";
          renderFileSlots();
          showBanner("success", `Attached ${doc.fileName} to "${slot.label}".`);
        } catch (err) {
          showBanner("error", err.message || "Manual attachment failed.");
        } finally {
          attachBtn.disabled = false;
          attachBtn.textContent = "Attach";
        }
      });

      pickerRow.appendChild(sel);
      pickerRow.appendChild(attachBtn);
      card.appendChild(pickerRow);

      // Direct Upload Missing File to Vault & Attach + Optional Draft SOP button
      const actionsRow = document.createElement("div");
      actionsRow.className = "uhc-slot-actions";

      const hiddenInput = document.createElement("input");
      hiddenInput.type = "file";
      hiddenInput.className = "hidden";
      hiddenInput.addEventListener("change", async () => {
        const file = hiddenInput.files && hiddenInput.files[0];
        hiddenInput.value = "";
        if (!file) return;
        await handleDirectUploadAndAttach(slot, file);
      });
      card.appendChild(hiddenInput);

      const uploadBtn = document.createElement("button");
      uploadBtn.type = "button";
      uploadBtn.className = "uhc-btn-outline";
      uploadBtn.textContent = "Upload to Vault & Attach";
      uploadBtn.addEventListener("click", () => hiddenInput.click());
      actionsRow.appendChild(uploadBtn);

      if (isSopSlot(slot)) {
        const sopBtn = document.createElement("button");
        sopBtn.type = "button";
        sopBtn.className = "uhc-btn-primary";
        sopBtn.textContent = "Draft SOP";
        sopBtn.addEventListener("click", () => handleDraftSop(slot, sopBtn));
        actionsRow.appendChild(sopBtn);
      }

      card.appendChild(actionsRow);
      els.fileSlotsList.appendChild(card);
    }
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || "");
        const commaIdx = result.indexOf(",");
        resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
      };
      reader.onerror = () => reject(new Error("Could not read selected file."));
      reader.readAsDataURL(file);
    });
  }

  async function handleDirectUploadAndAttach(slot, file) {
    if (!state.selectedStudentId) {
      showBanner("error", "Select a student first.");
      return;
    }
    showBanner("info", `Uploading "${file.name}" to Student Vault & attaching to portal...`);
    try {
      const base64Data = await fileToBase64(file);
      const mimeType = file.type || "application/pdf";
      const docType = slot.suggestedDocType || "OTHER";

      // 1. Save permanently into Student Vault
      const resp = await apiFetch(`/api/extension/students/${encodeURIComponent(state.selectedStudentId)}/documents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          docType,
          fileName: file.name,
          mimeType,
          base64Data,
        }),
      });
      const saved = await resp.json();

      // 2. Attach directly into portal input slot
      const tab = await getActiveTab();
      const attachRes = await callSingleFrame(tab.id, slot.frameId, "attachManualFile", {
        uid: slot.uid,
        fileName: saved.document?.fileName || file.name,
        mimeType,
        base64Data,
      });
      if (!attachRes || !attachRes.ok) {
        throw new Error(attachRes?.error || "Saved to Vault, but could not attach to portal input.");
      }

      slot.attachedFileName = saved.document?.fileName || file.name;
      slot.attachedMimeType = mimeType;
      slot.attachedSizeBytes = file.size;
      slot.missingReason = "";

      await fetchStudentDetail(state.selectedStudentId, true);
      renderFileSlots();
      showBanner("success", `Saved "${file.name}" to Student Vault and attached to portal.`);
    } catch (err) {
      showBanner("error", err.message || "Failed to upload and attach file.");
    }
  }

  // ==========================================
  // DRAFT SOP -> SAVE AS CLEAN PDF & ATTACH
  // ==========================================
  async function handleDraftSop(slotItem, triggerBtn) {
    if (!state.selectedStudentId) return;
    triggerBtn.disabled = true;
    const origText = triggerBtn.textContent;
    triggerBtn.textContent = "Drafting SOP...";
    showBanner("info", "Generating tailored Motivation Letter / SOP draft...");

    try {
      const resp = await apiFetch("/api/extension/draft-sop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentId: state.selectedStudentId,
          pageUrl: state.lastPageContext.pageUrl,
          pageTitle: state.lastPageContext.pageTitle,
          programHeading: state.lastPageContext.programHeading,
          slotLabel: slotItem.label,
        }),
      });
      const data = await resp.json();
      state.activeSopTargetSlot = slotItem;
      els.sopDraftTitle.textContent = data.title || "Statement of Purpose";
      els.sopDraftMeta.textContent = `${data.university || "Target University"} · ${data.program || "Target Program"} · ${
        data.wordCount || 0
      } words`;
      const slugUni = String(data.university || "University")
        .replace(/[^a-zA-Z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 36);
      els.sopFilenameInput.value = `SOP_${slugUni || "Application"}.pdf`;
      els.sopDraftTextarea.value = data.draftText || "";
      els.sopDraftCard.classList.remove("hidden");
      switchTab("docs");
      showBanner("success", "SOP draft ready. Review and click Save as Clean PDF to Vault & Attach.");
    } catch (err) {
      showBanner("error", err.message || "Failed to generate SOP draft.");
    } finally {
      triggerBtn.disabled = false;
      triggerBtn.textContent = origText;
    }
  }

  function buildCurrentSopPdf() {
    if (!window.UniHelpPdfWriter || typeof window.UniHelpPdfWriter.createSopPdfBase64 !== "function") {
      throw new Error("PDF generator unavailable.");
    }
    const rawName = (els.sopFilenameInput.value || "SOP_Application.pdf").trim();
    const fileName = rawName.toLowerCase().endsWith(".pdf") ? rawName : `${rawName}.pdf`;
    const pdf = window.UniHelpPdfWriter.createSopPdfBase64({
      title: els.sopDraftTitle.textContent || "Statement of Purpose",
      subtitle: els.sopDraftMeta.textContent || "",
      studentName: state.selectedStudentDetail?.fullName || "",
      bodyText: els.sopDraftTextarea.value || "",
    });
    return { fileName, ...pdf };
  }

  // ==========================================
  // CORE SCAN & AUTOFILL (MULTI-FRAME)
  // ==========================================
  async function downloadDocumentAsBase64(docId) {
    const resp = await apiFetch(`/api/extension/documents/${encodeURIComponent(docId)}/download`);
    const arrayBuffer = await resp.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  async function scanSlotsOnly() {
    if (!state.selectedStudentId) {
      showBanner("error", "Select a student first.");
      return;
    }
    try {
      const tab = await getActiveTab();
      const frameResults = await callAllFrames(tab.id, "scrapeForm", { emptyFilesOnly: false });
      const slots = [];
      for (const fr of frameResults) {
        for (const fi of fr.result.fileInputs || []) {
          slots.push({
            uid: fi.uid,
            frameId: fr.frameId,
            label: fi.label || fi.name || "File Upload Slot",
            englishLabel: "",
            accept: fi.accept || "",
            required: Boolean(fi.required),
            attachedFileName: fi.currentFileName || "",
            attachedSizeBytes: fi.currentFileSizeBytes || 0,
            attachedMimeType: "",
            suggestedDocType: "",
            missingReason: "",
          });
        }
      }
      state.detectedFileSlots = slots;
      renderFileSlots();
      showBanner("info", `Detected ${slots.length} file upload slot(s) across page & frames.`);
    } catch (err) {
      showBanner("error", err.message || "Could not scan portal upload slots.");
    }
  }

  async function runAutoFill({ docsOnly = false, advanceNext = false }) {
    if (!state.token) {
      switchTab("connect");
      showBanner("error", "Connect your counselor Bearer token or Sync Code first.");
      return;
    }
    if (!state.selectedStudentId) {
      showBanner("error", "Select a student vault profile first.");
      return;
    }

    els.autofillAllBtn.disabled = true;
    if (els.autofillNextBtn) els.autofillNextBtn.disabled = true;
    els.attachDocsOnlyBtn.disabled = true;
    els.wizardNotice.classList.add("hidden");

    showBanner(
      "info",
      docsOnly
        ? "Scanning empty file slots & upload buttons across page & frames..."
        : "Scanning form fields, dropdowns, popups & file slots with Gemini AI..."
    );

    try {
      const tab = await getActiveTab();
      let frameResults = await callAllFrames(tab.id, "scrapeForm", { emptyFilesOnly: docsOnly });
      if (!frameResults || frameResults.length === 0) {
        throw new Error("Could not read form on this page. Reload the portal tab and try again.");
      }

      // If page is in Read-Only view mode (0 fields) with an Edit / Bearbeiten button, unlock it automatically!
      if (!docsOnly) {
        const initialFieldTotal = frameResults.reduce((acc, f) => acc + (f.result?.fields?.length || 0), 0);
        const editFrame = frameResults.find((f) => f.result?.hasEditUnlockButton);
        if (initialFieldTotal === 0 && editFrame) {
          showBanner("info", "Unlocking read-only Edit / Bearbeiten mode on portal...");
          await callSingleFrame(tab.id, editFrame.frameId, "unlockReadOnlyEditMode", {});
          frameResults = await callAllFrames(tab.id, "scrapeForm", { emptyFilesOnly: false });
        }
      }

      const maxPasses = docsOnly ? 1 : 3;
      let totalFilled = 0;
      let totalAttached = 0;
      let totalSkipped = 0;
      let totalInferred = 0;
      const undoableFramesSet = new Set();
      let latestEssayDrafts = [];
      let latestDetectedFileSlots = [];
      let latestMissingDocs = [];
      let cascadePassesRun = 0;

      for (let pass = 1; pass <= maxPasses; pass++) {
        if (pass > 1) {
          showBanner("info", `Portal revealed new fields after dropdown/PostBack — running pass ${pass}...`);
          frameResults = await callAllFrames(tab.id, "scrapeForm", { emptyFilesOnly: false });
          if (!frameResults || frameResults.length === 0) break;
        }
        cascadePassesRun = pass;

        const mainFrame = frameResults.find((f) => f.frameId === 0)?.result || frameResults[0].result;
        state.lastPageContext = {
          pageUrl: mainFrame.pageUrl || tab.url || "",
          pageTitle: mainFrame.pageTitle || tab.title || "",
          programHeading: frameResults
            .map((f) => f.result.programHeading)
            .filter(Boolean)
            .join(" | ")
            .slice(0, 480),
        };

        const uidToFrameId = new Map();
        const allFields = [];
        const allFileInputs = [];
        const rawSlotsByUid = new Map();

        for (const fr of frameResults) {
          for (const field of fr.result.fields || []) {
            uidToFrameId.set(field.uid, fr.frameId);
            allFields.push(field);
          }
          // Only map file inputs on pass 1 (or docsOnly) so we don't re-upload files during cascading field passes
          if (pass === 1 || docsOnly) {
            for (const fi of fr.result.fileInputs || []) {
              uidToFrameId.set(fi.uid, fr.frameId);
              allFileInputs.push({
                uid: fi.uid,
                label: fi.label,
                name: fi.name,
                id: fi.id,
                accept: fi.accept,
                required: fi.required,
                isModalUploadTrigger: Boolean(fi.isModalUploadTrigger),
                surroundingText: fi.surroundingText,
              });
              rawSlotsByUid.set(fi.uid, {
                uid: fi.uid,
                frameId: fr.frameId,
                label: fi.label || fi.name || "File Upload Slot",
                englishLabel: "",
                accept: fi.accept || "",
                required: Boolean(fi.required),
                attachedFileName: fi.currentFileName || "",
                attachedSizeBytes: fi.currentFileSizeBytes || 0,
                attachedMimeType: "",
                suggestedDocType: "",
                missingReason: "",
              });
            }
          }
        }

        if (docsOnly && allFileInputs.length === 0) {
          showBanner("success", "No empty file upload slots remain on this page.");
          return;
        }

        if (pass > 1 && allFields.length === 0) {
          break;
        }

        const mapResp = await apiFetch("/api/extension/map-form", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            studentId: state.selectedStudentId,
            pageUrl: state.lastPageContext.pageUrl,
            pageTitle: state.lastPageContext.pageTitle,
            programHeading: state.lastPageContext.programHeading,
            fields: docsOnly ? [] : allFields,
            fileInputs: pass === 1 || docsOnly ? allFileInputs : [],
          }),
        });
        const mapped = await mapResp.json();

        const lang = String(mapped.detectedLanguage || "en").toLowerCase().slice(0, 2);
        state.detectedLanguage = lang;
        if (lang && lang !== "en") {
          const langName = LANGUAGE_NAMES[lang] || lang.toUpperCase();
          els.langNotice.textContent = `${langName} portal detected — Gemini mapped foreign labels and added English helper text.`;
          els.langNotice.classList.remove("hidden");
        } else {
          els.langNotice.classList.add("hidden");
        }

        // Download raw bytes for matched Vault files (pass 1 / docsOnly)
        const attachmentsByFrame = new Map();
        const matchedFileInfoByUid = new Map();
        const failedDownloads = [];
        if (pass === 1 || docsOnly) {
          for (const fm of mapped.fileMappings || []) {
            const fId = uidToFrameId.get(fm.uid) ?? 0;
            try {
              const base64Data = await downloadDocumentAsBase64(fm.docId);
              const list = attachmentsByFrame.get(fId) || [];
              list.push({
                uid: fm.uid,
                fileName: fm.fileName,
                mimeType: fm.mimeType,
                base64Data,
              });
              attachmentsByFrame.set(fId, list);
              matchedFileInfoByUid.set(fm.uid, fm);
            } catch (dlErr) {
              failedDownloads.push({
                uid: fm.uid,
                label: rawSlotsByUid.get(fm.uid)?.label || fm.fileName || "Document Upload",
                suggestedDocType: "OTHER",
                reason: `Vault file "${fm.fileName}" could not be read (${dlErr?.message || "re-upload in Vault"}).`,
              });
            }
          }
          if (failedDownloads.length > 0) {
            mapped.missingDocs = [...(mapped.missingDocs || []), ...failedDownloads];
          }
        }

        const fieldsByFrame = new Map();
        if (!docsOnly) {
          for (const fm of mapped.fieldMappings || []) {
            const fId = uidToFrameId.get(fm.uid) ?? 0;
            const list = fieldsByFrame.get(fId) || [];
            list.push(fm);
            fieldsByFrame.set(fId, list);
          }
        }

        const missingByFrame = new Map();
        const missingByUid = new Map();
        if (pass === 1 || docsOnly) {
          for (const md of mapped.missingDocs || []) {
            const fId = uidToFrameId.get(md.uid) ?? 0;
            const list = missingByFrame.get(fId) || [];
            list.push(md);
            missingByFrame.set(fId, list);
            missingByUid.set(md.uid, md);
          }
          latestMissingDocs = mapped.missingDocs || [];
        }

        const targetFrames = new Set([
          ...fieldsByFrame.keys(),
          ...attachmentsByFrame.keys(),
          ...missingByFrame.keys(),
        ]);

        let passFilled = 0;
        let passDomMutated = false;
        let passRemainingEmpty = 0;
        const attachedMetaByUid = new Map();

        for (const fId of targetFrames) {
          const res = await callSingleFrame(tab.id, fId, "applyAutoFill", {
            skipFields: docsOnly,
            emptyFilesOnly: docsOnly,
            // Always protect already-filled values on cascade pass 2+ so earlier fields are preserved
            protectEditedFields: pass > 1 ? true : Boolean(els.protectEditedCheckbox.checked),
            fieldMappings: fieldsByFrame.get(fId) || [],
            fileAttachments: pass === 1 || docsOnly ? attachmentsByFrame.get(fId) || [] : [],
            missingDocs: pass === 1 || docsOnly ? missingByFrame.get(fId) || [] : [],
          });
          if (res && res.ok) {
            passFilled += res.filledCount || 0;
            totalFilled += res.filledCount || 0;
            totalAttached += res.attachedCount || 0;
            totalSkipped += res.skippedProtected || 0;
            totalInferred += res.inferredCount || 0;
            if (res.canUndo) undoableFramesSet.add(fId);
            if (res.domMutated || (res.newFieldsAppeared || 0) > 0) passDomMutated = true;
            passRemainingEmpty += res.remainingEmptyCount || 0;
            for (const am of res.attachedMeta || []) {
              attachedMetaByUid.set(am.uid, am);
            }
          }
        }

        if (!docsOnly) {
          const fieldMapByUid = new Map(allFields.map((f) => [f.uid, f]));
          const newDrafts = (mapped.essayDrafts || []).map((ed) => {
            const src = fieldMapByUid.get(ed.uid);
            return {
              uid: ed.uid,
              frameId: uidToFrameId.get(ed.uid) ?? 0,
              questionLabel: ed.questionLabel || src?.label || "Open-Ended Question",
              englishTranslation: ed.englishTranslation || "",
              maxLength: ed.maxLength || src?.maxLength || undefined,
              surroundingText: src?.surroundingText || "",
              draftText: ed.draftText || "",
            };
          });
          if (newDrafts.length > 0 || pass === 1) {
            latestEssayDrafts = newDrafts;
          }
        }

        if (pass === 1 || docsOnly) {
          const nextSlots = [];
          for (const [uid, baseSlot] of rawSlotsByUid.entries()) {
            const attachedMeta = attachedMetaByUid.get(uid);
            const matchedInfo = matchedFileInfoByUid.get(uid);
            const missingInfo = missingByUid.get(uid);

            if (attachedMeta) {
              baseSlot.attachedFileName = attachedMeta.fileName;
              baseSlot.attachedSizeBytes = attachedMeta.byteLength || matchedInfo?.fileSizeBytes || 0;
              baseSlot.attachedMimeType = matchedInfo?.mimeType || "";
            }
            if (missingInfo) {
              baseSlot.suggestedDocType = missingInfo.suggestedDocType || "";
              baseSlot.missingReason = missingInfo.reason || "";
              if (missingInfo.englishLabel) baseSlot.englishLabel = missingInfo.englishLabel;
            }
            nextSlots.push(baseSlot);
          }
          latestDetectedFileSlots = nextSlots;
        }

        // Decide whether another cascade pass is needed (CAS Campus / WebForms revealed new fields after dropdown/postback)
        if (docsOnly || !passDomMutated || passFilled === 0 || passRemainingEmpty === 0) {
          break;
        }
      }

      state.canUndoFrames = Array.from(undoableFramesSet);
      els.undoAutofillBtn.disabled = state.canUndoFrames.length === 0;

      if (!docsOnly) {
        state.essayDrafts = latestEssayDrafts;
        renderEssayDesk();
      }

      state.detectedFileSlots = latestDetectedFileSlots;
      renderFileSlots();

      els.runSummary.classList.remove("hidden");
      if (!docsOnly) {
        els.sumFields.textContent = String(totalFilled);
        els.sumEssays.textContent = String(state.essayDrafts.length);
      }
      els.sumFiles.textContent = String(totalAttached);
      els.sumMissing.textContent = String(latestMissingDocs.length);

      prefillLogApplicationForm();

      // Safe "Fill & Next →" advancement (NEVER clicks final Submit / Antrag absenden!)
      let advancedLabel = "";
      if (advanceNext && !docsOnly) {
        const nextFrame = frameResults.find((f) => f.result?.hasSafeNextStep);
        if (nextFrame) {
          showBanner("info", `Filled ${totalFilled} field(s) — clicking "${nextFrame.result.nextStepLabel || "Next"}"...`);
          const navRes = await callSingleFrame(tab.id, nextFrame.frameId, "clickSafeNextStep", {});
          if (navRes && navRes.ok) {
            advancedLabel = navRes.clickedLabel || "Next";
          }
        }
      }

      const parts = [];
      if (!docsOnly) parts.push(`Filled ${totalFilled} field(s)`);
      if (cascadePassesRun > 1) parts.push(`${cascadePassesRun} cascade passes`);
      if (!docsOnly && totalInferred > 0) parts.push(`${totalInferred} AI-inferred (verify amber)`);
      if (totalSkipped > 0) parts.push(`${totalSkipped} protected`);
      if (totalAttached > 0) parts.push(`attached ${totalAttached} file(s)`);
      if (!docsOnly && state.essayDrafts.length > 0) {
        parts.push(`${state.essayDrafts.length} essay(s) ready in Review Desk`);
      }
      if (latestMissingDocs.length > 0) {
        parts.push(`${latestMissingDocs.length} missing doc(s) in Docs tab`);
      }
      if (advancedLabel) {
        parts.push(`moved forward via "${advancedLabel}"`);
      } else if (advanceNext) {
        parts.push("stopped here (no safe Next button — review before submitting)");
      }
      showBanner(latestMissingDocs.length > 0 ? "info" : "success", parts.join(" · ") || "Scan completed.");
    } catch (err) {
      showBanner("error", err.message || "AutoFill failed.");
    } finally {
      els.autofillAllBtn.disabled = false;
      if (els.autofillNextBtn) els.autofillNextBtn.disabled = false;
      els.attachDocsOnlyBtn.disabled = false;
    }
  }

  function prefillLogApplicationForm() {
    const title = state.lastPageContext.pageTitle || "";
    const heading = state.lastPageContext.programHeading || "";
    if (!els.logUniversityInput.value.trim()) {
      try {
        const host = state.lastPageContext.pageUrl ? new URL(state.lastPageContext.pageUrl).hostname.replace(/^www\./, "") : "";
        els.logUniversityInput.value = title ? title.split(/[|\-–]/)[0].trim().slice(0, 80) : host;
      } catch {
        els.logUniversityInput.value = title.slice(0, 80);
      }
    }
    if (!els.logProgramInput.value.trim() && heading) {
      els.logProgramInput.value = heading.split("|")[0].trim().slice(0, 120);
    }
    if (els.logPortalUsernameInput && !els.logPortalUsernameInput.value.trim()) {
      const studentEmail = String(
        state.selectedStudentDetail?.extractedJson?.email || state.selectedStudentDetail?.email || ""
      ).trim();
      if (studentEmail) {
        els.logPortalUsernameInput.value = studentEmail;
      }
    }
  }

  // ==========================================
  // EVENT LISTENERS
  // ==========================================
  for (const btn of els.tabButtons) {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  }

  els.studentSearchInput.addEventListener("input", () => renderStudentOptions());

  els.studentSelect.addEventListener("change", async () => {
    await selectStudent(els.studentSelect.value);
  });

  els.refreshStudentBtn.addEventListener("click", async () => {
    if (!state.selectedStudentId) {
      await loadStudents();
      return;
    }
    await fetchStudentDetail(state.selectedStudentId, false);
  });

  els.autofillAllBtn.addEventListener("click", () => runAutoFill({ docsOnly: false, advanceNext: false }));
  if (els.autofillNextBtn) {
    els.autofillNextBtn.addEventListener("click", () => runAutoFill({ docsOnly: false, advanceNext: true }));
  }
  els.wizardRescanBtn.addEventListener("click", () => runAutoFill({ docsOnly: false, advanceNext: false }));
  els.attachDocsOnlyBtn.addEventListener("click", () => runAutoFill({ docsOnly: true, advanceNext: false }));
  els.scanSlotsOnlyBtn.addEventListener("click", () => scanSlotsOnly());

  els.undoAutofillBtn.addEventListener("click", async () => {
    if (state.canUndoFrames.length === 0) return;
    try {
      const tab = await getActiveTab();
      let restored = 0;
      for (const fId of state.canUndoFrames) {
        const res = await callSingleFrame(tab.id, fId, "undoAutoFill", {});
        restored += res?.restoredCount || 0;
      }
      state.canUndoFrames = [];
      els.undoAutofillBtn.disabled = true;
      showBanner("info", `Restored ${restored} field(s) to their original values.`);
    } catch (err) {
      showBanner("error", err.message || "Could not undo autofill.");
    }
  });

  // Log Application controls
  els.toggleLogAppBtn.addEventListener("click", () => {
    prefillLogApplicationForm();
    els.logAppCard.classList.toggle("hidden");
  });

  els.closeLogAppBtn.addEventListener("click", () => {
    els.logAppCard.classList.add("hidden");
  });

  els.submitLogAppBtn.addEventListener("click", async () => {
    if (!state.selectedStudentId) {
      showBanner("error", "Select a student first.");
      return;
    }
    const university = els.logUniversityInput.value.trim();
    if (!university) {
      showBanner("error", "Enter a university or portal name.");
      return;
    }
    els.submitLogAppBtn.disabled = true;
    try {
      const attachedDocs = state.detectedFileSlots.filter((s) => s.attachedFileName).map((s) => s.attachedFileName);
      const missingDocs = state.detectedFileSlots
        .filter((s) => !s.attachedFileName && s.suggestedDocType)
        .map((s) => s.suggestedDocType);

      const portalUsername = els.logPortalUsernameInput ? els.logPortalUsernameInput.value.trim() : "";
      const portalPassword = els.logPortalPasswordInput ? els.logPortalPasswordInput.value : "";

      await apiFetch(`/api/extension/students/${encodeURIComponent(state.selectedStudentId)}/applications`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          university,
          program: els.logProgramInput.value.trim(),
          portalUrl: state.lastPageContext.pageUrl || "",
          portalUsername: portalUsername || undefined,
          portalPassword: portalPassword || undefined,
          attachedDocs,
          missingDocs,
          notes: els.logNotesInput.value.trim(),
          status: els.logStatusSelect.value || "submitted",
        }),
      });
      els.logAppCard.classList.add("hidden");
      els.logNotesInput.value = "";
      if (els.logPortalPasswordInput) els.logPortalPasswordInput.value = "";
      await fetchStudentDetail(state.selectedStudentId, true);
      showBanner("success", `Logged "${university}" in ${state.selectedStudentDetail?.fullName || "student"}'s Application History.`);
    } catch (err) {
      showBanner("error", err.message || "Failed to log application.");
    } finally {
      els.submitLogAppBtn.disabled = false;
    }
  });

  // Draft SOP PDF Drawer buttons
  els.closeSopBtn.addEventListener("click", () => {
    els.sopDraftCard.classList.add("hidden");
  });

  els.copySopBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(els.sopDraftTextarea.value);
      showBanner("success", "SOP text copied to clipboard.");
    } catch {
      showBanner("error", "Could not access clipboard.");
    }
  });

  els.downloadSopPdfBtn.addEventListener("click", () => {
    try {
      const { fileName, base64Data } = buildCurrentSopPdf();
      const binary = atob(base64Data);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      showBanner("error", err.message || "Failed to generate SOP PDF.");
    }
  });

  els.saveAttachSopPdfBtn.addEventListener("click", async () => {
    if (!state.selectedStudentId) {
      showBanner("error", "Select a student first.");
      return;
    }
    els.saveAttachSopPdfBtn.disabled = true;
    els.saveAttachSopPdfBtn.textContent = "Generating PDF & Saving...";
    try {
      const { fileName, base64Data, byteLength } = buildCurrentSopPdf();

      // 1. Upload clean PDF into Student Vault under SOP category
      const resp = await apiFetch(`/api/extension/students/${encodeURIComponent(state.selectedStudentId)}/documents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          docType: "SOP",
          fileName,
          mimeType: "application/pdf",
          base64Data,
        }),
      });
      const saved = await resp.json();
      const savedName = saved.document?.fileName || fileName;

      // 2. Attach directly into portal SOP slot if one was targeted
      let attachedMsg = "";
      if (state.activeSopTargetSlot && state.activeSopTargetSlot.uid) {
        const tab = await getActiveTab();
        const attachRes = await callSingleFrame(tab.id, state.activeSopTargetSlot.frameId, "attachManualFile", {
          uid: state.activeSopTargetSlot.uid,
          fileName: savedName,
          mimeType: "application/pdf",
          base64Data,
        });
        if (attachRes && attachRes.ok) {
          state.activeSopTargetSlot.attachedFileName = savedName;
          state.activeSopTargetSlot.attachedMimeType = "application/pdf";
          state.activeSopTargetSlot.attachedSizeBytes = byteLength;
          state.activeSopTargetSlot.missingReason = "";
          attachedMsg = " and attached to the portal SOP slot";
        }
      }

      await fetchStudentDetail(state.selectedStudentId, true);
      renderFileSlots();
      els.sopDraftCard.classList.add("hidden");
      showBanner("success", `Saved "${savedName}" to Student Vault${attachedMsg}.`);
    } catch (err) {
      showBanner("error", err.message || "Failed to save SOP PDF.");
    } finally {
      els.saveAttachSopPdfBtn.disabled = false;
      els.saveAttachSopPdfBtn.textContent = "Save as Clean PDF to Vault & Attach";
    }
  });

  // Bavarian GPA Calculator events
  els.bavNd.addEventListener("input", recomputeBavarian);
  els.bavNmax.addEventListener("input", recomputeBavarian);
  els.bavNmin.addEventListener("input", recomputeBavarian);
  for (const btn of els.bavPresetBtns) {
    btn.addEventListener("click", () => {
      els.bavNmax.value = btn.dataset.nmax || "4.0";
      els.bavNmin.value = btn.dataset.nmin || "2.0";
      recomputeBavarian();
    });
  }
  els.copyBavarianBtn.addEventListener("click", async () => {
    if (!state.lastBavarianGrade) return;
    try {
      await navigator.clipboard.writeText(state.lastBavarianGrade);
      showBanner("success", `Copied German grade ${state.lastBavarianGrade} to clipboard.`);
    } catch {}
  });

  els.profileSearchInput.addEventListener("input", renderQuickCopyProfile);

  // Connect & 1-Click Sync Code events
  els.applySyncCodeBtn.addEventListener("click", async () => {
    const raw = (els.syncCodeInput.value || "").trim();
    if (!raw) {
      showBanner("error", "Paste your Sync Code from Admin → Extension & API Settings.");
      return;
    }
    try {
      const b64 = raw.replace(/^uhc_sync_/i, "").trim();
      const jsonStr = atob(b64);
      const parsed = JSON.parse(jsonStr);
      const base = String(parsed.apiBaseUrl || "").trim().replace(/\/$/, "");
      const tok = String(parsed.token || "").trim();
      if (!base || !tok) throw new Error("Sync Code is incomplete.");

      state.apiBaseUrl = base;
      state.token = tok;
      els.apiBaseUrl.value = base;
      els.apiToken.value = tok;
      els.syncCodeInput.value = "";
      await chrome.storage.local.set({ apiBaseUrl: base, token: tok });
      switchTab("autofill");
      await loadStudents();
    } catch {
      showBanner("error", "Invalid Sync Code. Copy a fresh Sync Code from Extension & API Settings.");
    }
  });

  els.saveConnectBtn.addEventListener("click", async () => {
    const base = (els.apiBaseUrl.value || DEFAULT_BASE_URL).trim().replace(/\/$/, "");
    const tok = (els.apiToken.value || "").trim();
    if (!base || !tok) {
      showBanner("error", "Enter both the API Base URL and your Counselor Bearer Token.");
      return;
    }
    state.apiBaseUrl = base;
    state.token = tok;
    await chrome.storage.local.set({ apiBaseUrl: base, token: tok });
    switchTab("autofill");
    await loadStudents();
  });

  // Listen for background relays (right-click Ask Gemini + SPA Wizard step change)
  chrome.runtime.onMessage.addListener((message) => {
    if (!message || !message.type) return;
    if (message.type === "PENDING_GEMINI_BOX" && message.payload) {
      handlePendingRightClickBox(message.payload);
    }
    if (message.type === "SIDEPANEL_WIZARD_STEP_CHANGED") {
      els.wizardNoticeText.textContent = `Detected ${message.fieldCount || "new"} interactive fields on this step.`;
      els.wizardNotice.classList.remove("hidden");
    }
  });

  // Init
  (async function init() {
    els.versionLabel.textContent = `v${getCurrentManifestVersion()}`;
    const stored = await chrome.storage.local.get([
      "apiBaseUrl",
      "token",
      "selectedStudentId",
      "recentStudentIds",
      "pendingGeminiBox",
    ]);
    state.apiBaseUrl = stored.apiBaseUrl || DEFAULT_BASE_URL;
    state.token = stored.token || "";
    state.selectedStudentId = stored.selectedStudentId || "";
    state.recentStudentIds = Array.isArray(stored.recentStudentIds) ? stored.recentStudentIds : [];
    els.apiBaseUrl.value = state.apiBaseUrl;
    els.apiToken.value = state.token;

    if (!state.token) {
      switchTab("connect");
    } else {
      switchTab("autofill");
      await loadStudents();
      if (stored.pendingGeminiBox && Date.now() - (stored.pendingGeminiBox.timestamp || 0) < 30000) {
        await handlePendingRightClickBox(stored.pendingGeminiBox);
      }
    }
  })();
})();
