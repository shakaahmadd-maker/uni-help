(() => {
  const DEFAULT_BASE_URL = "https://unihelpconsultants.com";

  let state = {
    apiBaseUrl: DEFAULT_BASE_URL,
    token: "",
    students: [],
    selectedStudentId: "",
    selectedStudentDetail: null,
    lastPageContext: { pageUrl: "", pageTitle: "", programHeading: "" },
    missingDocs: [],
  };

  const els = {
    versionLabel: document.getElementById("ext-version-label"),
    updateBanner: document.getElementById("update-banner"),
    updateBannerTitle: document.getElementById("update-banner-title"),
    updateBannerText: document.getElementById("update-banner-text"),
    updateBannerLink: document.getElementById("update-banner-link"),
    tabBtnConnect: document.getElementById("tab-btn-connect"),
    tabBtnAutofill: document.getElementById("tab-btn-autofill"),
    tabConnect: document.getElementById("tab-connect"),
    tabAutofill: document.getElementById("tab-autofill"),
    statusBanner: document.getElementById("status-banner"),
    apiBaseUrl: document.getElementById("api-base-url"),
    apiToken: document.getElementById("api-token"),
    saveConnectBtn: document.getElementById("save-connect-btn"),
    studentSelect: document.getElementById("student-select"),
    refreshStudentBtn: document.getElementById("refresh-student-btn"),
    studentMeta: document.getElementById("student-meta"),
    studentStatusVal: document.getElementById("student-status-val"),
    studentDocsVal: document.getElementById("student-docs-val"),
    openVaultLink: document.getElementById("open-vault-link"),
    autofillAllBtn: document.getElementById("autofill-all-btn"),
    attachDocsOnlyBtn: document.getElementById("attach-docs-only-btn"),
    runSummary: document.getElementById("run-summary"),
    sumFields: document.getElementById("sum-fields"),
    sumFiles: document.getElementById("sum-files"),
    sumMissing: document.getElementById("sum-missing"),
    missingDocsCard: document.getElementById("missing-docs-card"),
    missingCountLabel: document.getElementById("missing-count-label"),
    missingDocsList: document.getElementById("missing-docs-list"),
    sopDraftCard: document.getElementById("sop-draft-card"),
    sopDraftTitle: document.getElementById("sop-draft-title"),
    sopDraftMeta: document.getElementById("sop-draft-meta"),
    sopDraftTextarea: document.getElementById("sop-draft-textarea"),
    closeSopBtn: document.getElementById("close-sop-btn"),
    copySopBtn: document.getElementById("copy-sop-btn"),
    downloadSopBtn: document.getElementById("download-sop-btn"),
  };

  function getCurrentManifestVersion() {
    try {
      return chrome.runtime.getManifest().version || "1.0.0";
    } catch {
      return "1.0.0";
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

  function showBanner(type, message) {
    if (!message) {
      els.statusBanner.classList.add("hidden");
      return;
    }
    els.statusBanner.className = `uhc-banner ${type}`;
    els.statusBanner.textContent = message;
  }

  function switchTab(tabName) {
    const isConnect = tabName === "connect";
    els.tabBtnConnect.classList.toggle("active", isConnect);
    els.tabBtnAutofill.classList.toggle("active", !isConnect);
    els.tabConnect.classList.toggle("hidden", !isConnect);
    els.tabAutofill.classList.toggle("hidden", isConnect);
  }

  function checkForExtensionUpdate(latestVersion) {
    const current = getCurrentManifestVersion();
    els.versionLabel.textContent = `v${current}`;
    if (latestVersion && compareSemver(latestVersion, current) > 0) {
      els.updateBannerTitle.textContent = `Update available: v${latestVersion}`;
      els.updateBannerText.textContent = `You are running v${current}. Download the latest zip from Admin Settings.`;
      els.updateBannerLink.href = `${state.apiBaseUrl.replace(/\/$/, "")}/admin/extension-settings`;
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
      showBanner("success", `Synced ${state.students.length} student vault profile(s).`);
      if (state.selectedStudentId) {
        await fetchStudentDetail(state.selectedStudentId, true);
      }
    } catch (err) {
      showBanner("error", err.message || "Could not load students. Check Bearer token.");
    }
  }

  function renderStudentOptions() {
    const previous = state.selectedStudentId;
    els.studentSelect.textContent = "";
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent =
      state.students.length > 0 ? "Select a student..." : "No student vaults found";
    els.studentSelect.appendChild(placeholder);

    for (const st of state.students) {
      const opt = document.createElement("option");
      opt.value = st.id;
      opt.textContent = `${st.fullName} (${st.docCount} files · ${st.status})`;
      els.studentSelect.appendChild(opt);
    }

    if (previous && state.students.some((s) => s.id === previous)) {
      els.studentSelect.value = previous;
    }
  }

  async function fetchStudentDetail(studentId, silent = false) {
    if (!studentId) {
      state.selectedStudentDetail = null;
      els.studentMeta.classList.add("hidden");
      return null;
    }
    if (!silent) {
      showBanner("info", "Refreshing student vault documents...");
    }
    els.refreshStudentBtn.disabled = true;
    try {
      const resp = await apiFetch(`/api/extension/students/${encodeURIComponent(studentId)}`);
      const detail = await resp.json();
      state.selectedStudentDetail = detail;

      els.studentStatusVal.textContent = detail.status === "verified" ? "Verified" : "Draft";
      els.studentDocsVal.textContent = String((detail.documents || []).length);
      els.openVaultLink.href = `${state.apiBaseUrl.replace(/\/$/, "")}/admin/students/${encodeURIComponent(
        detail.studentId || detail.id
      )}/vault`;
      els.studentMeta.classList.remove("hidden");

      if (!silent) {
        showBanner(
          "success",
          `Refreshed ${detail.fullName}: ${(detail.documents || []).length} document(s) ready in Vault.`
        );
      }
      return detail;
    } catch (err) {
      showBanner("error", err.message || "Failed to refresh student profile.");
      return null;
    } finally {
      els.refreshStudentBtn.disabled = false;
    }
  }

  function isSopSlot(item) {
    const docType = String(item.suggestedDocType || "").toUpperCase();
    if (docType === "SOP") return true;
    const hay = `${item.label || ""} ${item.reason || ""}`.toLowerCase();
    return /sop|statement\s*of\s*purpose|motivation|lom|personal\s*statement|motivationsschreiben/.test(hay);
  }

  function renderMissingDocs(missingDocs) {
    state.missingDocs = Array.isArray(missingDocs) ? missingDocs : [];
    els.missingDocsList.textContent = "";

    if (state.missingDocs.length === 0) {
      els.missingDocsCard.classList.add("hidden");
      return;
    }

    els.missingCountLabel.textContent = `${state.missingDocs.length} flagged`;
    els.missingDocsCard.classList.remove("hidden");

    for (const item of state.missingDocs) {
      const card = document.createElement("div");
      card.className = "uhc-missing-item";

      const badge = document.createElement("div");
      badge.className = "uhc-missing-badge";
      badge.textContent = `Missing: ${item.suggestedDocType} — Upload to Vault or attach manually`;

      const slotTitle = document.createElement("div");
      slotTitle.className = "uhc-missing-slot";
      slotTitle.textContent = item.label || "File Upload Slot";

      const reason = document.createElement("div");
      reason.className = "uhc-missing-reason";
      reason.textContent = item.reason || "No matching document found in student vault.";

      card.appendChild(badge);
      card.appendChild(slotTitle);
      card.appendChild(reason);

      if (isSopSlot(item)) {
        const sopBtn = document.createElement("button");
        sopBtn.type = "button";
        sopBtn.className = "uhc-btn-sop";
        sopBtn.textContent = "Draft SOP";
        sopBtn.addEventListener("click", () => handleDraftSop(item, sopBtn));
        card.appendChild(sopBtn);
      }

      els.missingDocsList.appendChild(card);
    }
  }

  async function handleDraftSop(missingItem, triggerBtn) {
    if (!state.selectedStudentId) return;
    triggerBtn.disabled = true;
    triggerBtn.textContent = "Drafting SOP with Gemini...";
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
          slotLabel: missingItem.label,
        }),
      });
      const data = await resp.json();
      els.sopDraftTitle.textContent = data.title || "Draft Statement of Purpose";
      els.sopDraftMeta.textContent = `${data.university || "Target University"} · ${
        data.program || "Target Program"
      } · ${data.wordCount || 0} words`;
      els.sopDraftTextarea.value = data.draftText || "";
      els.sopDraftCard.classList.remove("hidden");
      showBanner("success", "SOP draft generated for counselor review.");
    } catch (err) {
      showBanner("error", err.message || "Failed to generate SOP draft.");
    } finally {
      triggerBtn.disabled = false;
      triggerBtn.textContent = "Draft SOP";
    }
  }

  async function getActiveTab() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tabs || tabs.length === 0 || !tabs[0].id) {
      throw new Error("No active browser tab found.");
    }
    return tabs[0];
  }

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

  async function runAutoFill({ docsOnly = false }) {
    if (!state.token) {
      switchTab("connect");
      showBanner("error", "Configure your Extension API Bearer token first.");
      return;
    }
    if (!state.selectedStudentId) {
      showBanner("error", "Select a student vault profile first.");
      return;
    }

    els.autofillAllBtn.disabled = true;
    els.attachDocsOnlyBtn.disabled = true;
    showBanner(
      "info",
      docsOnly
        ? "Scanning empty file upload slots and matching Vault documents..."
        : "Scanning form fields & file slots with Gemini AI..."
    );

    try {
      const tab = await getActiveTab();
      const scrapeResp = await chrome.tabs.sendMessage(tab.id, {
        type: "SCRAPE_FORM",
        emptyFilesOnly: docsOnly,
      });

      if (!scrapeResp || !scrapeResp.ok) {
        throw new Error("Could not read form on this page. Reload the portal tab and try again.");
      }

      const scraped = scrapeResp.data;
      state.lastPageContext = {
        pageUrl: scraped.pageUrl || "",
        pageTitle: scraped.pageTitle || "",
        programHeading: scraped.programHeading || "",
      };

      if (docsOnly && (!scraped.fileInputs || scraped.fileInputs.length === 0)) {
        renderMissingDocs([]);
        showBanner("success", "No empty file upload slots remain on this page.");
        return;
      }

      const mapResp = await apiFetch("/api/extension/map-form", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentId: state.selectedStudentId,
          pageUrl: scraped.pageUrl,
          pageTitle: scraped.pageTitle,
          programHeading: scraped.programHeading,
          fields: docsOnly ? [] : scraped.fields || [],
          fileInputs: scraped.fileInputs || [],
        }),
      });
      const mapped = await mapResp.json();

      // Download raw bytes for every matched document
      const fileAttachments = [];
      for (const fm of mapped.fileMappings || []) {
        const base64Data = await downloadDocumentAsBase64(fm.docId);
        fileAttachments.push({
          uid: fm.uid,
          fileName: fm.fileName,
          mimeType: fm.mimeType,
          base64Data,
        });
      }

      const applyResp = await chrome.tabs.sendMessage(tab.id, {
        type: "APPLY_AUTOFILL",
        skipFields: docsOnly,
        emptyFilesOnly: docsOnly,
        fieldMappings: docsOnly ? [] : mapped.fieldMappings || [],
        fileAttachments,
        missingDocs: mapped.missingDocs || [],
      });

      els.runSummary.classList.remove("hidden");
      if (!docsOnly) {
        els.sumFields.textContent = String(applyResp?.filledCount || 0);
      }
      els.sumFiles.textContent = String(applyResp?.attachedCount || 0);
      els.sumMissing.textContent = String((mapped.missingDocs || []).length);

      renderMissingDocs(mapped.missingDocs || []);

      if ((mapped.missingDocs || []).length > 0) {
        showBanner(
          "info",
          `Attached ${applyResp?.attachedCount || 0} document(s). ${
            mapped.missingDocs.length
          } missing document slot(s) highlighted in red.`
        );
      } else {
        showBanner(
          "success",
          docsOnly
            ? `Auto-attached ${applyResp?.attachedCount || 0} document(s) without modifying filled text fields.`
            : `Filled ${applyResp?.filledCount || 0} field(s) and attached ${
                applyResp?.attachedCount || 0
              } document(s).`
        );
      }
    } catch (err) {
      showBanner("error", err.message || "AutoFill failed.");
    } finally {
      els.autofillAllBtn.disabled = false;
      els.attachDocsOnlyBtn.disabled = false;
    }
  }

  // Event listeners
  els.tabBtnConnect.addEventListener("click", () => switchTab("connect"));
  els.tabBtnAutofill.addEventListener("click", () => switchTab("autofill"));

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

  els.studentSelect.addEventListener("change", async () => {
    state.selectedStudentId = els.studentSelect.value;
    await chrome.storage.local.set({ selectedStudentId: state.selectedStudentId });
    await fetchStudentDetail(state.selectedStudentId, true);
  });

  els.refreshStudentBtn.addEventListener("click", async () => {
    if (!state.selectedStudentId) {
      await loadStudents();
      return;
    }
    await fetchStudentDetail(state.selectedStudentId, false);
  });

  els.autofillAllBtn.addEventListener("click", () => runAutoFill({ docsOnly: false }));
  els.attachDocsOnlyBtn.addEventListener("click", () => runAutoFill({ docsOnly: true }));

  els.closeSopBtn.addEventListener("click", () => {
    els.sopDraftCard.classList.add("hidden");
  });

  els.copySopBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(els.sopDraftTextarea.value);
      showBanner("success", "SOP draft copied to clipboard.");
    } catch {
      showBanner("error", "Could not access clipboard. Select and copy text manually.");
    }
  });

  els.downloadSopBtn.addEventListener("click", () => {
    const text = els.sopDraftTextarea.value || "";
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "UniHelp_Draft_SOP.txt";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });

  // Init
  (async function init() {
    els.versionLabel.textContent = `v${getCurrentManifestVersion()}`;
    const stored = await chrome.storage.local.get(["apiBaseUrl", "token", "selectedStudentId"]);
    state.apiBaseUrl = stored.apiBaseUrl || DEFAULT_BASE_URL;
    state.token = stored.token || "";
    state.selectedStudentId = stored.selectedStudentId || "";
    els.apiBaseUrl.value = state.apiBaseUrl;
    els.apiToken.value = state.token;

    if (!state.token) {
      switchTab("connect");
    } else {
      switchTab("autofill");
      await loadStudents();
    }
  })();
})();
