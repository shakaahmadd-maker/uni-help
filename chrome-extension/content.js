(() => {
  if (window.__unihelpContentInjected) return;
  window.__unihelpContentInjected = true;

  let uidCounter = 0;

  function ensureUid(el) {
    let uid = el.getAttribute("data-unihelp-uid");
    if (!uid) {
      uidCounter += 1;
      uid = `uhc_${Date.now().toString(36)}_${uidCounter}`;
      el.setAttribute("data-unihelp-uid", uid);
    }
    return uid;
  }

  function isElementVisible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0;
  }

  function getLabelText(el) {
    const parts = [];
    if (el.id) {
      const explicit = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (explicit && explicit.textContent) parts.push(explicit.textContent.trim());
    }
    const parentLabel = el.closest("label");
    if (parentLabel && parentLabel.textContent) {
      parts.push(parentLabel.textContent.trim());
    }
    const ariaLabel = el.getAttribute("aria-label");
    if (ariaLabel) parts.push(ariaLabel.trim());

    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const ref = document.getElementById(labelledBy);
      if (ref && ref.textContent) parts.push(ref.textContent.trim());
    }

    if (parts.length === 0) {
      const container = el.closest("div, td, li, fieldset, section");
      if (container) {
        const heading = container.querySelector("label, legend, h3, h4, strong, .label, .field-label");
        if (heading && heading.textContent) {
          parts.push(heading.textContent.trim());
        }
      }
    }

    return parts
      .join(" ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 180);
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
      const nodes = document.querySelectorAll(sel);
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

  function scrapeForm(options = {}) {
    const emptyFilesOnly = Boolean(options.emptyFilesOnly);
    const fields = [];
    const fileInputs = [];

    if (!emptyFilesOnly) {
      const fieldEls = document.querySelectorAll("input, select, textarea");
      for (const el of fieldEls) {
        const tag = el.tagName.toLowerCase();
        const type = (el.getAttribute("type") || (tag === "textarea" ? "textarea" : tag === "select" ? "select" : "text")).toLowerCase();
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
        const desc = {
          uid,
          label: getLabelText(el),
          name: el.getAttribute("name") || "",
          id: el.id || "",
          placeholder: el.getAttribute("placeholder") || "",
          type,
          required: Boolean(el.required || el.getAttribute("aria-required") === "true"),
        };

        if (tag === "select") {
          desc.options = Array.from(el.options || [])
            .map((opt) => (opt.textContent || opt.value || "").trim())
            .filter(Boolean)
            .slice(0, 120);
        }

        fields.push(desc);
      }
    }

    const fileEls = document.querySelectorAll('input[type="file"]');
    for (const el of fileEls) {
      if (el.disabled) continue;
      if (emptyFilesOnly && el.files && el.files.length > 0) {
        continue;
      }
      const uid = ensureUid(el);
      fileInputs.push({
        uid,
        label: getLabelText(el),
        name: el.getAttribute("name") || "",
        id: el.id || "",
        accept: el.getAttribute("accept") || "",
        required: Boolean(el.required || el.getAttribute("aria-required") === "true"),
        hasFile: Boolean(el.files && el.files.length > 0),
      });
    }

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
    // Reset previous highlights first
    document.querySelectorAll('[data-unihelp-missing-flag="true"]').forEach((node) => {
      node.style.outline = "";
      node.style.outlineOffset = "";
      node.style.border = node.dataset.unihelpOrigBorder || "";
      node.style.backgroundColor = node.dataset.unihelpOrigBg || "";
      delete node.dataset.unihelpMissingFlag;
    });

    let flaggedCount = 0;
    for (const item of missingDocs || []) {
      const fileEl = document.querySelector(`[data-unihelp-uid="${CSS.escape(item.uid)}"]`);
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

  function applyFieldMappings(fieldMappings) {
    let filledCount = 0;
    for (const mapping of fieldMappings || []) {
      const el = document.querySelector(`[data-unihelp-uid="${CSS.escape(mapping.uid)}"]`);
      if (!el) continue;

      const tag = el.tagName.toLowerCase();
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
          filledCount += 1;
        }
      } else if (el.type === "checkbox" || el.type === "radio") {
        const truthy = ["true", "yes", "1", "checked", el.value.toLowerCase()].includes(
          String(mapping.value || "").toLowerCase().trim()
        );
        if (truthy) {
          el.checked = true;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          filledCount += 1;
        }
      } else {
        const nativeSetter = Object.getOwnPropertyDescriptor(
          tag === "textarea" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype,
          "value"
        )?.set;
        if (nativeSetter) {
          nativeSetter.call(el, mapping.value);
        } else {
          el.value = mapping.value;
        }
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        el.style.outline = "2px solid #1E3A8A";
        el.style.outlineOffset = "1px";
        filledCount += 1;
      }
    }
    return filledCount;
  }

  function attachFiles(attachments, emptyOnly = false) {
    let attachedCount = 0;
    for (const item of attachments || []) {
      const fileEl = document.querySelector(`[data-unihelp-uid="${CSS.escape(item.uid)}"]`);
      if (!fileEl || fileEl.type !== "file") continue;
      if (emptyOnly && fileEl.files && fileEl.files.length > 0) continue;

      try {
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
        attachedCount += 1;
      } catch (err) {
        console.warn("[UniHelp] Failed to attach file to input:", item.uid, err);
      }
    }
    return attachedCount;
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return;

    if (message.type === "SCRAPE_FORM") {
      sendResponse({ ok: true, data: scrapeForm({ emptyFilesOnly: Boolean(message.emptyFilesOnly) }) });
      return true;
    }

    if (message.type === "APPLY_AUTOFILL") {
      const filledCount = message.skipFields ? 0 : applyFieldMappings(message.fieldMappings || []);
      const attachedCount = attachFiles(message.fileAttachments || [], Boolean(message.emptyFilesOnly));
      const flaggedCount = highlightMissingDocs(message.missingDocs || []);
      sendResponse({ ok: true, filledCount, attachedCount, flaggedCount });
      return true;
    }

    if (message.type === "HIGHLIGHT_MISSING_DOCS") {
      const flaggedCount = highlightMissingDocs(message.missingDocs || []);
      sendResponse({ ok: true, flaggedCount });
      return true;
    }
  });
})();
