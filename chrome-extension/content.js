(() => {
  if (window.__unihelpContentInjected) return;
  window.__unihelpContentInjected = true;

  let uidCounter = 0;
  const uidToElement = new Map();
  const userEditedUids = new Set();
  const preFillSnapshots = new Map();
  let lastRightClickedElement = null;
  let lastKnownFormSignature = "";
  let wizardDebounceTimer = null;

  // ==========================================
  // SHADOW DOM-AWARE QUERY HELPERS
  // ==========================================
  function collectRoots(root = document, roots = []) {
    if (!root) return roots;
    roots.push(root);
    let nodes = [];
    try {
      nodes = root.querySelectorAll ? root.querySelectorAll("*") : [];
    } catch {
      return roots;
    }
    for (const node of nodes) {
      if (node.shadowRoot) {
        collectRoots(node.shadowRoot, roots);
      }
    }
    return roots;
  }

  function querySelectorAllDeep(selector, root = document) {
    const roots = collectRoots(root);
    const out = [];
    const seen = new Set();
    for (const r of roots) {
      let matched = [];
      try {
        matched = r.querySelectorAll(selector);
      } catch {
        continue;
      }
      for (const el of matched) {
        if (!seen.has(el)) {
          seen.add(el);
          out.push(el);
        }
      }
    }
    return out;
  }

  function findElementByUid(uid) {
    if (!uid) return null;
    const cached = uidToElement.get(uid);
    if (cached && cached.isConnected) return cached;
    const found = querySelectorAllDeep(`[data-unihelp-uid="${CSS.escape(uid)}"]`)[0] || null;
    if (found) uidToElement.set(uid, found);
    return found;
  }

  function ensureUid(el) {
    let uid = el.getAttribute("data-unihelp-uid");
    if (!uid) {
      uidCounter += 1;
      uid = `uhc_${Date.now().toString(36)}_${uidCounter}`;
      el.setAttribute("data-unihelp-uid", uid);
    }
    uidToElement.set(uid, el);
    return uid;
  }

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    try {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 || rect.height > 0;
    } catch {
      return false;
    }
  }

  function getLabelText(el) {
    const parts = [];
    const rootNode = el.getRootNode ? el.getRootNode() : document;
    if (el.id && rootNode && rootNode.querySelector) {
      try {
        const explicit = rootNode.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (explicit && explicit.textContent) parts.push(explicit.textContent.trim());
      } catch {}
    }
    const parentLabel = el.closest ? el.closest("label") : null;
    if (parentLabel && parentLabel.textContent) {
      parts.push(parentLabel.textContent.trim());
    }
    const ariaLabel = el.getAttribute("aria-label");
    if (ariaLabel) parts.push(ariaLabel.trim());

    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy && rootNode && rootNode.getElementById) {
      const ids = labelledBy.split(/\s+/).filter(Boolean);
      for (const id of ids) {
        const ref = rootNode.getElementById(id) || document.getElementById(id);
        if (ref && ref.textContent) parts.push(ref.textContent.trim());
      }
    }

    if (parts.length === 0 && el.closest) {
      const container = el.closest("mat-form-field, .form-group, .field, .ant-form-item, div, td, li, fieldset, section");
      if (container) {
        const heading = container.querySelector(
          "label, mat-label, legend, h3, h4, strong, .label, .field-label, .form-label, .ant-form-item-label"
        );
        if (heading && heading !== el && heading.textContent) {
          parts.push(heading.textContent.trim());
        }
      }
    }

    return parts
      .join(" ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 220);
  }

  function getSurroundingText(el) {
    if (!el || !el.closest) return "";
    const container = el.closest(
      "mat-form-field, .form-group, .field, .question, .ant-form-item, fieldset, tr, li, section, div"
    );
    if (!container) return "";
    const raw = (container.innerText || container.textContent || "").replace(/\s+/g, " ").trim();
    return raw.slice(0, 420);
  }

  function isLikelyEssayPrompt(el, label, placeholder, surroundingText) {
    const tag = el.tagName.toLowerCase();
    const maxLen = el.maxLength && el.maxLength > 0 ? el.maxLength : 0;
    const hay = `${label} ${placeholder} ${surroundingText}`.toLowerCase();

    // Never treat plain address/street/contact textareas as essay prompts
    if (
      /^(street|address|home address|mailing address|postal|residential|permanent address|anschrift|adresse|indirizzo)$/i.test(
        label.trim()
      )
    ) {
      return false;
    }

    const essayKeywords =
      /motivation|why\s+(do\s+you|this|choose|study|apply)|statement\s+of\s+purpose|personal\s+statement|career\s+goal|future\s+plan|research\s+(interest|proposal|summary|experience)|describe\s+your|explain\s+why|briefly\s+describe|elaborate|essay|cover\s+letter|purpose\s+of\s+(visit|stay|travel|study)|motivationsschreiben|studienziel|begründung|motivazione|lettre\s+de\s+motivation|objectif|projektbeschreibung|thesis\s+abstract|additional\s+information|tell\s+us\s+about/i;

    if (tag === "textarea") {
      if (/\b(address|street|anschrift|adresse|indirizzo)\b/i.test(label) && !essayKeywords.test(hay)) {
        return false;
      }
      return true;
    }

    if (el.isContentEditable) return true;
    if (maxLen >= 250 && essayKeywords.test(hay)) return true;
    if (essayKeywords.test(label) && (el.type === "text" || !el.type)) return true;

    return false;
  }

  function extractProgramHeading() {
    const selectors = [
      "h1",
      "h2",
      "[data-program]",
      "[class*='program' i]",
      "[class*='course' i]",
      "[class*='degree' i]",
      "[class*='application-title' i]",
      ".page-title",
      ".portal-header",
    ];
    const seen = new Set();
    const collected = [];

    for (const sel of selectors) {
      const nodes = querySelectorAllDeep(sel);
      for (const node of nodes) {
        if (!isElementVisible(node)) continue;
        const txt = (node.textContent || "").replace(/\s+/g, " ").trim();
        if (txt.length < 3 || txt.length > 180) continue;
        const key = txt.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        collected.push(txt);
        if (collected.length >= 4) break;
      }
      if (collected.length >= 4) break;
    }

    return collected.join(" | ").slice(0, 480);
  }

  // Track user's manual edits & right-clicked editable boxes
  document.addEventListener(
    "input",
    (evt) => {
      if (!evt.isTrusted) return;
      const target = evt.composedPath ? evt.composedPath()[0] : evt.target;
      if (target && target.getAttribute) {
        const uid = ensureUid(target);
        userEditedUids.add(uid);
      }
    },
    true
  );

  document.addEventListener(
    "contextmenu",
    (evt) => {
      const target = evt.composedPath ? evt.composedPath()[0] : evt.target;
      if (!target || !target.tagName) return;
      const tag = target.tagName.toLowerCase();
      if (tag === "textarea" || tag === "input" || target.isContentEditable) {
        lastRightClickedElement = target;
      }
    },
    true
  );

  // ==========================================
  // CUSTOM FRAMEWORK DROPDOWN DETECTION
  // ==========================================
  function isCustomDropdownElement(el) {
    if (!el || !el.tagName) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === "select" || tag === "input" || tag === "textarea") return false;
    if (tag === "mat-select") return true;
    const role = (el.getAttribute("role") || "").toLowerCase();
    if (role === "combobox" || role === "listbox") return true;
    const cls = typeof el.className === "string" ? el.className : "";
    if (/react-select__control|select2-selection|ant-select-selector|p-dropdown|v-select__slot/i.test(cls)) {
      return true;
    }
    return false;
  }

  function scrapeForm(options = {}) {
    const emptyFilesOnly = Boolean(options.emptyFilesOnly);
    const fields = [];
    const fileInputs = [];

    if (!emptyFilesOnly) {
      const fieldEls = querySelectorAllDeep("input, select, textarea, [contenteditable='true']");
      for (const el of fieldEls) {
        const tag = el.tagName.toLowerCase();
        const isEditableDiv = el.isContentEditable && tag !== "input" && tag !== "textarea";
        const type = isEditableDiv
          ? "textarea"
          : (el.getAttribute("type") || (tag === "textarea" ? "textarea" : tag === "select" ? "select" : "text")).toLowerCase();

        if (
          type === "file" ||
          type === "hidden" ||
          type === "submit" ||
          type === "button" ||
          type === "reset" ||
          type === "image" ||
          type === "password" ||
          el.disabled ||
          el.readOnly
        ) {
          continue;
        }
        if (!isElementVisible(el)) continue;

        const uid = ensureUid(el);
        const label = getLabelText(el);
        const placeholder = el.getAttribute("placeholder") || "";
        const surroundingText = getSurroundingText(el);
        const maxLength = el.maxLength && el.maxLength > 0 && el.maxLength < 50000 ? el.maxLength : undefined;
        const isEssay = isLikelyEssayPrompt(el, label, placeholder, surroundingText);

        const desc = {
          uid,
          label,
          name: el.getAttribute("name") || "",
          id: el.id || "",
          placeholder,
          type,
          required: Boolean(el.required || el.getAttribute("aria-required") === "true"),
          isEssay,
          surroundingText: surroundingText || undefined,
        };
        if (maxLength) desc.maxLength = maxLength;

        if (tag === "select") {
          desc.options = Array.from(el.options || [])
            .map((opt) => (opt.textContent || opt.value || "").trim())
            .filter(Boolean)
            .slice(0, 120);
        }

        fields.push(desc);
      }

      // Custom framework dropdowns (Angular Material, React-Select, Select2, Ant Design, ARIA comboboxes)
      const customSelects = querySelectorAllDeep(
        'mat-select, [role="combobox"], .react-select__control, .select2-selection, .ant-select-selector'
      );
      for (const el of customSelects) {
        if (!isCustomDropdownElement(el) || !isElementVisible(el)) continue;
        if (el.getAttribute("aria-disabled") === "true") continue;
        // Skip if this element already contains a scraped native select or input
        const innerInput = el.querySelector && el.querySelector('input[type="text"], input:not([type])');
        if (innerInput && innerInput.getAttribute("data-unihelp-uid")) continue;

        const uid = ensureUid(el);
        const label = getLabelText(el);
        const surroundingText = getSurroundingText(el);
        fields.push({
          uid,
          label,
          name: el.getAttribute("name") || el.getAttribute("formcontrolname") || "",
          id: el.id || "",
          placeholder: el.getAttribute("placeholder") || el.textContent?.trim().slice(0, 60) || "",
          type: "custom-select",
          required: el.getAttribute("aria-required") === "true",
          isCustomSelect: true,
          isEssay: false,
          surroundingText: surroundingText || undefined,
        });
      }
    }

    const fileEls = querySelectorAllDeep('input[type="file"]');
    for (const el of fileEls) {
      if (el.disabled) continue;
      const hasFile = Boolean(el.files && el.files.length > 0);
      if (emptyFilesOnly && hasFile) {
        continue;
      }
      const uid = ensureUid(el);
      const currentFile = hasFile ? el.files[0] : null;
      fileInputs.push({
        uid,
        label: getLabelText(el),
        name: el.getAttribute("name") || "",
        id: el.id || "",
        accept: el.getAttribute("accept") || "",
        required: Boolean(el.required || el.getAttribute("aria-required") === "true"),
        hasFile,
        currentFileName: currentFile ? currentFile.name : "",
        currentFileSizeBytes: currentFile ? currentFile.size : 0,
        surroundingText: getSurroundingText(el) || undefined,
      });
    }

    lastKnownFormSignature = `${fields.length}:${fileInputs.length}:${window.location.href}`;

    return {
      pageUrl: window.location.href,
      pageTitle: document.title || "",
      programHeading: extractProgramHeading(),
      fields,
      fileInputs,
    };
  }

  function findHighlightTarget(fileInput) {
    if (isElementVisible(fileInput)) return fileInput;
    const parentLabel = fileInput.closest("label");
    if (parentLabel && isElementVisible(parentLabel)) return parentLabel;
    const wrapper = fileInput.closest(".dropzone, .upload-box, .file-upload, div, td");
    if (wrapper && isElementVisible(wrapper)) return wrapper;
    return fileInput;
  }

  function clearMissingHighlight(fileInput) {
    const target = findHighlightTarget(fileInput);
    if (!target) return;
    if (target.dataset.unihelpMissingFlag === "true") {
      target.style.outline = "";
      target.style.outlineOffset = "";
      target.style.border = target.dataset.unihelpOrigBorder || "";
      target.style.backgroundColor = target.dataset.unihelpOrigBg || "";
      delete target.dataset.unihelpMissingFlag;
    }
  }

  function highlightMissingDocs(missingDocs) {
    querySelectorAllDeep('[data-unihelp-missing-flag="true"]').forEach((node) => {
      node.style.outline = "";
      node.style.outlineOffset = "";
      node.style.border = node.dataset.unihelpOrigBorder || "";
      node.style.backgroundColor = node.dataset.unihelpOrigBg || "";
      delete node.dataset.unihelpMissingFlag;
    });

    let flaggedCount = 0;
    for (const item of missingDocs || []) {
      const fileEl = findElementByUid(item.uid);
      if (!fileEl) continue;
      const target = findHighlightTarget(fileEl);
      if (!target) continue;

      target.dataset.unihelpOrigBorder = target.style.border || "";
      target.dataset.unihelpOrigBg = target.style.backgroundColor || "";
      target.dataset.unihelpMissingFlag = "true";
      target.style.outline = "2px solid #DC2626";
      target.style.outlineOffset = "2px";
      target.style.backgroundColor = "rgba(254, 242, 242, 0.65)";
      target.title = `Missing: ${item.suggestedDocType} — ${item.reason || "Upload to Vault or attach manually"}`;
      flaggedCount += 1;
    }
    return flaggedCount;
  }

  function setNativeValue(el, value) {
    const tag = el.tagName.toLowerCase();
    if (el.isContentEditable && tag !== "input" && tag !== "textarea") {
      el.focus();
      el.textContent = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    const proto = tag === "textarea" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const nativeSetter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (nativeSetter) {
      nativeSetter.call(el, value);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function selectCustomDropdownOption(el, targetValue) {
    const wanted = String(targetValue || "").toLowerCase().trim();
    if (!wanted) return false;
    try {
      el.click();
      await sleep(160);
      const optionSelectors = [
        '[role="option"]',
        "mat-option",
        ".select2-results__option",
        ".ant-select-item-option",
        ".react-select__option",
        ".p-dropdown-item",
        ".v-list-item",
      ].join(", ");
      const options = querySelectorAllDeep(optionSelectors).filter((opt) => isElementVisible(opt));
      const exact = options.find((opt) => (opt.textContent || "").toLowerCase().trim() === wanted);
      const partial =
        exact ||
        options.find((opt) => {
          const txt = (opt.textContent || "").toLowerCase().trim();
          return txt.includes(wanted) || (txt.length > 2 && wanted.includes(txt));
        });
      if (partial) {
        partial.click();
        el.style.outline = "2px solid #1E3A8A";
        el.style.outlineOffset = "1px";
        return true;
      }
      // Close open dropdown gracefully
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      return false;
    } catch {
      return false;
    }
  }

  function snapshotElementBeforeFill(uid, el) {
    if (preFillSnapshots.has(uid)) return;
    const tag = el.tagName.toLowerCase();
    if (el.type === "checkbox" || el.type === "radio") {
      preFillSnapshots.set(uid, { kind: "checked", value: Boolean(el.checked), outline: el.style.outline || "" });
    } else if (el.isContentEditable && tag !== "input" && tag !== "textarea") {
      preFillSnapshots.set(uid, { kind: "text", value: el.textContent || "", outline: el.style.outline || "" });
    } else if (tag === "input" || tag === "textarea" || tag === "select") {
      preFillSnapshots.set(uid, { kind: "value", value: el.value || "", outline: el.style.outline || "" });
    }
  }

  async function applyFieldMappings(fieldMappings, options = {}) {
    const protectEditedFields = Boolean(options.protectEditedFields);
    let filledCount = 0;
    let skippedProtected = 0;

    for (const mapping of fieldMappings || []) {
      const el = findElementByUid(mapping.uid);
      if (!el) continue;

      const tag = el.tagName.toLowerCase();

      // Protect manually edited or already populated text inputs when toggle is ON
      if (protectEditedFields) {
        if (userEditedUids.has(mapping.uid)) {
          skippedProtected += 1;
          continue;
        }
        if ((tag === "input" || tag === "textarea") && el.type !== "checkbox" && el.type !== "radio") {
          if (String(el.value || "").trim().length > 0) {
            skippedProtected += 1;
            continue;
          }
        }
      }

      if (isCustomDropdownElement(el)) {
        const ok = await selectCustomDropdownOption(el, mapping.value);
        if (ok) filledCount += 1;
        continue;
      }

      snapshotElementBeforeFill(mapping.uid, el);

      if (tag === "select") {
        const wanted = String(mapping.value || "").toLowerCase().trim();
        const option = Array.from(el.options || []).find(
          (o) =>
            (o.textContent || "").toLowerCase().trim() === wanted ||
            (o.value || "").toLowerCase().trim() === wanted ||
            (o.textContent || "").toLowerCase().includes(wanted)
        );
        if (option) {
          el.value = option.value;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          el.style.outline = "2px solid #1E3A8A";
          el.style.outlineOffset = "1px";
          filledCount += 1;
        }
      } else if (el.type === "checkbox" || el.type === "radio") {
        const truthy = ["true", "yes", "1", "checked", String(el.value || "").toLowerCase()].includes(
          String(mapping.value || "").toLowerCase().trim()
        );
        if (truthy) {
          el.checked = true;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          filledCount += 1;
        }
      } else {
        setNativeValue(el, String(mapping.value || ""));
        el.style.outline = "2px solid #1E3A8A";
        el.style.outlineOffset = "1px";
        filledCount += 1;
      }
    }
    return { filledCount, skippedProtected, canUndo: preFillSnapshots.size > 0 };
  }

  function undoAutoFill() {
    let restoredCount = 0;
    for (const [uid, snap] of preFillSnapshots.entries()) {
      const el = findElementByUid(uid);
      if (!el) continue;
      if (snap.kind === "checked") {
        el.checked = Boolean(snap.value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      } else if (snap.kind === "text") {
        el.textContent = snap.value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
      } else {
        setNativeValue(el, snap.value);
      }
      el.style.outline = snap.outline || "";
      el.style.outlineOffset = "";
      restoredCount += 1;
    }
    preFillSnapshots.clear();
    return { restoredCount };
  }

  function insertSingleAnswer(payload) {
    const { uid, text } = payload || {};
    const el = findElementByUid(uid);
    if (!el) return { ok: false, error: "Target input is no longer visible on the page." };
    snapshotElementBeforeFill(uid, el);
    setNativeValue(el, String(text || ""));
    el.style.outline = "2px solid #16A34A";
    el.style.outlineOffset = "1px";
    try {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch {}
    return { ok: true };
  }

  function attachSingleFileToInput(fileEl, item) {
    const binary = atob(item.base64Data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const file = new File([bytes], item.fileName, {
      type: item.mimeType || "application/pdf",
    });
    const dt = new DataTransfer();
    dt.items.add(file);
    fileEl.files = dt.files;
    fileEl.dispatchEvent(new Event("input", { bubbles: true }));
    fileEl.dispatchEvent(new Event("change", { bubbles: true }));
    clearMissingHighlight(fileEl);
    const target = findHighlightTarget(fileEl);
    if (target) {
      target.style.outline = "2px solid #16A34A";
      target.style.outlineOffset = "2px";
    }
    return bytes.length;
  }

  function attachFiles(attachments, emptyOnly = false) {
    let attachedCount = 0;
    const attachedMeta = [];
    for (const item of attachments || []) {
      const fileEl = findElementByUid(item.uid);
      if (!fileEl || fileEl.type !== "file") continue;
      if (emptyOnly && fileEl.files && fileEl.files.length > 0) continue;

      try {
        const byteLength = attachSingleFileToInput(fileEl, item);
        attachedCount += 1;
        attachedMeta.push({ uid: item.uid, fileName: item.fileName, byteLength });
      } catch (err) {
        console.warn("[UniHelp] Failed to attach file to input:", item.uid, err);
      }
    }
    return { attachedCount, attachedMeta };
  }

  function attachManualFile(item) {
    const fileEl = findElementByUid(item?.uid);
    if (!fileEl || fileEl.type !== "file") {
      return { ok: false, error: "File upload slot not found on page." };
    }
    try {
      const byteLength = attachSingleFileToInput(fileEl, item);
      return { ok: true, byteLength, fileName: item.fileName };
    } catch (err) {
      return { ok: false, error: err?.message || "Failed to attach file." };
    }
  }

  function getLastContextTextbox() {
    const el = lastRightClickedElement || document.activeElement;
    if (!el || !el.tagName) return null;
    const tag = el.tagName.toLowerCase();
    if (tag !== "textarea" && tag !== "input" && !el.isContentEditable) return null;

    const uid = ensureUid(el);
    const label = getLabelText(el) || el.getAttribute("placeholder") || el.getAttribute("name") || "Portal Question";
    const maxLength = el.maxLength && el.maxLength > 0 && el.maxLength < 50000 ? el.maxLength : undefined;
    const currentValue = el.isContentEditable ? el.textContent || "" : el.value || "";

    return {
      uid,
      questionLabel: label,
      surroundingText: getSurroundingText(el),
      maxLength,
      currentValue,
      pageUrl: window.location.href,
      pageTitle: document.title || "",
      programHeading: extractProgramHeading(),
    };
  }

  // Multi-Step SPA Wizard Detection (uni-assist, DreamApply, React/Angular portals)
  function scheduleWizardCheck() {
    if (wizardDebounceTimer) clearTimeout(wizardDebounceTimer);
    wizardDebounceTimer = setTimeout(() => {
      try {
        const inputs = querySelectorAllDeep("input:not([type='hidden']), select, textarea").filter((el) =>
          isElementVisible(el)
        );
        const fileEls = querySelectorAllDeep('input[type="file"]');
        const sig = `${inputs.length}:${fileEls.length}:${window.location.href}`;
        if (lastKnownFormSignature && sig !== lastKnownFormSignature && inputs.length + fileEls.length >= 2) {
          lastKnownFormSignature = sig;
          chrome.runtime
            .sendMessage({
              type: "WIZARD_STEP_CHANGED",
              url: window.location.href,
              fieldCount: inputs.length + fileEls.length,
            })
            .catch(() => {});
        }
      } catch {}
    }, 900);
  }

  try {
    const observer = new MutationObserver(() => {
      if (lastKnownFormSignature) scheduleWizardCheck();
    });
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }
  } catch {}

  // Expose unified API for multi-frame chrome.scripting.executeScript orchestration
  window.__unihelpContentApi = {
    scrapeForm,
    async applyAutoFill(payload) {
      const p = payload || {};
      const fieldResult = p.skipFields
        ? { filledCount: 0, skippedProtected: 0, canUndo: preFillSnapshots.size > 0 }
        : await applyFieldMappings(p.fieldMappings || [], {
            protectEditedFields: Boolean(p.protectEditedFields),
          });
      const fileResult = attachFiles(p.fileAttachments || [], Boolean(p.emptyFilesOnly));
      const flaggedCount = highlightMissingDocs(p.missingDocs || []);
      return {
        ok: true,
        filledCount: fieldResult.filledCount,
        skippedProtected: fieldResult.skippedProtected,
        canUndo: fieldResult.canUndo,
        attachedCount: fileResult.attachedCount,
        attachedMeta: fileResult.attachedMeta,
        flaggedCount,
      };
    },
    undoAutoFill,
    insertSingleAnswer,
    attachManualFile,
    highlightMissingDocs,
    getLastContextTextbox,
  };

  // Maintain direct message listener compatibility as well
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return;

    if (message.type === "SCRAPE_FORM") {
      sendResponse({ ok: true, data: scrapeForm({ emptyFilesOnly: Boolean(message.emptyFilesOnly) }) });
      return true;
    }

    if (message.type === "APPLY_AUTOFILL") {
      window.__unihelpContentApi
        .applyAutoFill(message)
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ ok: false, error: err?.message || "AutoFill failed" }));
      return true;
    }

    if (message.type === "UNDO_AUTOFILL") {
      sendResponse({ ok: true, ...undoAutoFill() });
      return true;
    }

    if (message.type === "INSERT_SINGLE_ANSWER") {
      sendResponse(insertSingleAnswer(message));
      return true;
    }

    if (message.type === "ATTACH_MANUAL_FILE") {
      sendResponse(attachManualFile(message));
      return true;
    }

    if (message.type === "HIGHLIGHT_MISSING_DOCS") {
      const flaggedCount = highlightMissingDocs(message.missingDocs || []);
      sendResponse({ ok: true, flaggedCount });
      return true;
    }
  });
})();
