(() => {
  if (window.__unihelpContentInjected) return;
  window.__unihelpContentInjected = true;

  let uidCounter = 0;
  const uidToElement = new Map();
  const radioGroupsByUid = new Map();
  const checkboxGroupsByUid = new Map();
  const userEditedUids = new Set();
  const preFillSnapshots = new Map();
  let lastRightClickedElement = null;
  let lastKnownFormSignature = "";
  let wizardDebounceTimer = null;

  // ==========================================
  // TEXT NORMALIZATION & SYNONYM HELPERS
  // ==========================================
  function normalizeText(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[.,;:!?*]/g, " ")
      .replace(/\s+/g, " ")
      .toLowerCase()
      .trim();
  }

  const MONTH_SYNONYMS = [
    ["1", "01", "jan", "january", "janvier", "januar", "gennaio", "enero"],
    ["2", "02", "feb", "february", "fevrier", "februar", "febbraio", "febrero"],
    ["3", "03", "mar", "march", "mars", "marz", "maerz", "marzo"],
    ["4", "04", "apr", "april", "avril", "aprile", "abril"],
    ["5", "05", "may", "mai", "maggio", "mayo"],
    ["6", "06", "jun", "june", "juin", "juni", "giugno", "junio"],
    ["7", "07", "jul", "july", "juillet", "juli", "luglio", "julio"],
    ["8", "08", "aug", "august", "aout", "agosto"],
    ["9", "09", "sep", "sept", "september", "septembre", "settembre", "septiembre"],
    ["10", "oct", "october", "octobre", "oktober", "ottobre", "octubre"],
    ["11", "nov", "november", "novembre", "noviembre"],
    ["12", "dec", "december", "decembre", "dezember", "dicembre", "diciembre"],
  ];

  const RADIO_SYNONYM_GROUPS = [
    ["male", "m", "mr", "mister", "monsieur", "herr", "signor", "sig", "sr", "senor", "man", "homme", "mannlich", "maennlich", "maschio", "masculin"],
    ["female", "f", "mrs", "ms", "miss", "madame", "mme", "mademoiselle", "mlle", "frau", "signora", "sig ra", "sra", "senora", "woman", "femme", "weiblich", "femmina", "feminin"],
    ["other", "neutral", "non binary", "non-binary", "divers", "autre", "altro", "mx", "unspecified"],
    ["yes", "true", "oui", "ja", "si", "1"],
    ["no", "false", "non", "nein", "0"],
  ];

  function getMonthIndex(norm) {
    for (let i = 0; i < MONTH_SYNONYMS.length; i++) {
      if (MONTH_SYNONYMS[i].includes(norm)) return i;
    }
    return -1;
  }

  function findRadioSynonymGroup(norm) {
    for (const grp of RADIO_SYNONYM_GROUPS) {
      if (grp.includes(norm)) return grp;
    }
    return null;
  }

  function isPlaceholderOptionText(text, value) {
    const norm = normalizeText(text);
    if (!norm) return true;
    if (String(value || "").trim() === "" && /^(please\s+)?(select|choose|pick|day|month|year|jour|mois|annee|tag|monat|jahr|giorno|mese|anno|choisir|selectionner|bitte\s+wahlen|seleziona|--)/.test(norm)) {
      return true;
    }
    return /^(--\s*)?(please\s+select|select\s+an?\s+option|choose|day|month|year|jour|mois|annee|tag|monat|jahr)(\s*--)?$/.test(norm);
  }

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

  function getOptionOwnLabel(el) {
    const rootNode = el.getRootNode ? el.getRootNode() : document;
    if (el.id && rootNode && rootNode.querySelector) {
      try {
        const explicit = rootNode.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (explicit && explicit.textContent && explicit.textContent.trim()) {
          return explicit.textContent.replace(/\s+/g, " ").trim();
        }
      } catch {}
    }
    const parentLabel = el.closest ? el.closest("label") : null;
    if (parentLabel && parentLabel.textContent && parentLabel.textContent.trim()) {
      return parentLabel.textContent.replace(/\s+/g, " ").trim();
    }
    const aria = el.getAttribute("aria-label");
    if (aria && aria.trim()) return aria.trim();
    if (el.getAttribute("role") === "radio" && el.textContent && el.textContent.trim()) {
      return el.textContent.replace(/\s+/g, " ").trim();
    }
    if (el.nextSibling && el.nextSibling.textContent && el.nextSibling.textContent.trim()) {
      return el.nextSibling.textContent.replace(/\s+/g, " ").trim();
    }
    if (el.nextElementSibling && el.nextElementSibling.textContent && el.nextElementSibling.textContent.trim()) {
      return el.nextElementSibling.textContent.replace(/\s+/g, " ").trim();
    }
    return String(el.value || "").trim();
  }

  function getGroupLabelForRadios(radioEls) {
    const first = radioEls[0];
    if (!first) return "";
    const optionTexts = new Set(radioEls.map((r) => normalizeText(getOptionOwnLabel(r))).filter(Boolean));

    const fieldset = first.closest ? first.closest("fieldset") : null;
    if (fieldset) {
      const legend = fieldset.querySelector("legend");
      if (legend && legend.textContent && legend.textContent.trim()) {
        return legend.textContent.replace(/\s+/g, " ").trim().slice(0, 180);
      }
    }

    const radioGroupEl = first.closest ? first.closest('[role="radiogroup"]') : null;
    if (radioGroupEl) {
      const aria = radioGroupEl.getAttribute("aria-label");
      if (aria && aria.trim()) return aria.trim();
      const labelledBy = radioGroupEl.getAttribute("aria-labelledby");
      if (labelledBy) {
        const rootNode = first.getRootNode ? first.getRootNode() : document;
        const ref = (rootNode.getElementById && rootNode.getElementById(labelledBy)) || document.getElementById(labelledBy);
        if (ref && ref.textContent) return ref.textContent.replace(/\s+/g, " ").trim().slice(0, 180);
      }
    }

    // Walk up ancestors to find the closest container with a heading/label that is NOT one of the radio options
    let cur = first.parentElement;
    for (let depth = 0; cur && depth < 6; depth++) {
      const candidates = cur.querySelectorAll(
        ":scope > label, :scope > legend, :scope > .label, :scope > .field-label, :scope > .form-label, :scope > .control-label, :scope > p, :scope > span, :scope > div > label, :scope > h3, :scope > h4, :scope > strong"
      );
      for (const cand of candidates) {
        if (radioEls.some((r) => cand.contains(r))) continue;
        const txt = (cand.textContent || "").replace(/\s+/g, " ").trim();
        if (!txt || txt.length > 140) continue;
        if (optionTexts.has(normalizeText(txt))) continue;
        return txt;
      }
      cur = cur.parentElement;
    }

    return first.getAttribute("name") || "";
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
      const txt = parentLabel.textContent.trim();
      if (txt && !parts.includes(txt)) parts.push(txt);
    }
    const ariaLabel = el.getAttribute("aria-label");
    if (ariaLabel && !parts.includes(ariaLabel.trim())) parts.push(ariaLabel.trim());

    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy && rootNode && rootNode.getElementById) {
      const ids = labelledBy.split(/\s+/).filter(Boolean);
      for (const id of ids) {
        const ref = rootNode.getElementById(id) || document.getElementById(id);
        if (ref && ref.textContent) {
          const txt = ref.textContent.trim();
          if (txt && !parts.includes(txt)) parts.push(txt);
        }
      }
    }

    if (parts.length === 0 && el.closest) {
      const container = el.closest(
        "mat-form-field, .form-group, .form-field, .field, .ant-form-item, .mb-4, .mb-3, fieldset, tr, li, section, div"
      );
      if (container) {
        const heading = container.querySelector(
          "label, mat-label, legend, h3, h4, strong, .label, .field-label, .form-label, .control-label, .ant-form-item-label"
        );
        if (heading && heading !== el && !el.contains(heading) && heading.textContent) {
          parts.push(heading.textContent.trim());
        }
      }
    }

    // If still empty, check parent's parent (common in split DOB select wrappers and custom dropdown wrappers)
    if (parts.length === 0 && el.parentElement && el.parentElement.parentElement) {
      const outer = el.parentElement.parentElement;
      const heading = outer.querySelector(
        ":scope > label, :scope > legend, :scope > .label, :scope > .form-label, :scope > .field-label, :scope > span, :scope > p"
      );
      if (heading && heading !== el && !heading.contains(el) && heading.textContent) {
        const txt = heading.textContent.replace(/\s+/g, " ").trim();
        if (txt && txt.length <= 120) parts.push(txt);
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
      "mat-form-field, .form-group, .form-field, .field, .question, .ant-form-item, fieldset, tr, li, section, div"
    );
    if (!container) return "";
    const raw = (container.innerText || container.textContent || "").replace(/\s+/g, " ").trim();
    return raw.slice(0, 420);
  }

  function isLikelyEssayPrompt(el, label, placeholder, surroundingText) {
    const tag = el.tagName.toLowerCase();
    const maxLen = el.maxLength && el.maxLength > 0 ? el.maxLength : 0;
    const hay = `${label} ${placeholder} ${surroundingText}`.toLowerCase();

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
    if (tag === "mat-select" || tag === "ng-select") return true;
    const role = (el.getAttribute("role") || "").toLowerCase();
    if (role === "combobox" || role === "listbox") return true;
    const hasPopup = (el.getAttribute("aria-haspopup") || "").toLowerCase();
    if (hasPopup === "listbox") return true;
    const cls = typeof el.className === "string" ? el.className : "";
    if (
      /react-select__control|select2-selection|ant-select-selector|p-dropdown|v-select__slot|vs__dropdown-toggle|ng-select-container|choices__inner|ts-control|ss-main|multiselect__tags/i.test(
        cls
      )
    ) {
      return true;
    }
    if (tag === "button" && el.getAttribute("aria-expanded") !== null) {
      const txt = normalizeText(el.textContent || "");
      if (
        /^(please\s+select|select|choose|choisir|selectionner|bitte\s+wahlen|seleziona|--\s*please\s+select\s*--)$/.test(
          txt
        ) ||
        el.classList.contains("dropdown-toggle")
      ) {
        return true;
      }
    }
    return false;
  }

  function findHiddenBackedSelect(customEl) {
    if (!customEl || !customEl.parentElement) return null;
    const container =
      customEl.closest(".choices, .select2, .form-group, .form-field, .field, div") ||
      customEl.parentElement;
    if (!container) return null;
    const sel = container.querySelector("select");
    if (sel && sel.options && sel.options.length > 1) return sel;
    return null;
  }

  function scrapeForm(options = {}) {
    const emptyFilesOnly = Boolean(options.emptyFilesOnly);
    const fields = [];
    const fileInputs = [];
    radioGroupsByUid.clear();
    checkboxGroupsByUid.clear();

    if (!emptyFilesOnly) {
      const fieldEls = querySelectorAllDeep("input, select, textarea, [contenteditable='true']");
      const radioBuckets = new Map(); // groupKey -> array of radio inputs
      const radioOrder = [];
      const checkboxBuckets = new Map(); // groupKey -> array of checkbox inputs
      const checkboxOrder = [];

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

        // Radios may have visually hidden native inputs wrapped inside styled <label> cards
        if (type === "radio") {
          const parentLabel = el.closest ? el.closest("label") : null;
          const visible = isElementVisible(el) || (parentLabel && isElementVisible(parentLabel));
          if (!visible) continue;
          const groupName = el.getAttribute("name") || "";
          const rootKey = el.form ? `form_${Array.from(document.forms).indexOf(el.form)}` : "doc";
          const bucketKey = groupName ? `${rootKey}::${groupName}` : `single::${ensureUid(el)}`;
          if (!radioBuckets.has(bucketKey)) {
            radioBuckets.set(bucketKey, []);
            radioOrder.push(bucketKey);
          }
          radioBuckets.get(bucketKey).push(el);
          continue;
        }

        // Group multi-option checkboxes sharing the same name (e.g. funding sources / languages)
        if (type === "checkbox") {
          const parentLabel = el.closest ? el.closest("label") : null;
          const visible = isElementVisible(el) || (parentLabel && isElementVisible(parentLabel));
          if (!visible) continue;
          const groupName = (el.getAttribute("name") || "").replace(/\[\]$/, "");
          const rootKey = el.form ? `form_${Array.from(document.forms).indexOf(el.form)}` : "doc";
          const fieldset = el.closest ? el.closest("fieldset") : null;
          const bucketKey = groupName
            ? `${rootKey}::cb::${groupName}`
            : fieldset
            ? `${rootKey}::cb_fs::${ensureUid(fieldset)}`
            : `single_cb::${ensureUid(el)}`;
          if (!checkboxBuckets.has(bucketKey)) {
            checkboxBuckets.set(bucketKey, []);
            checkboxOrder.push(bucketKey);
          }
          checkboxBuckets.get(bucketKey).push(el);
          continue;
        }

        if (!isElementVisible(el)) continue;

        const uid = ensureUid(el);
        const label = getLabelText(el);
        let placeholder = el.getAttribute("placeholder") || "";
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
          const allOpts = Array.from(el.options || []);
          if (!desc.placeholder && allOpts.length > 0) {
            const firstTxt = (allOpts[0].textContent || "").trim();
            if (isPlaceholderOptionText(firstTxt, allOpts[0].value)) {
              desc.placeholder = firstTxt;
            }
          }
          // Include up to 320 options so full country/nationality lists (200-260 items) are NEVER truncated!
          desc.options = allOpts
            .map((opt) => (opt.textContent || opt.value || "").replace(/\s+/g, " ").trim())
            .filter(Boolean)
            .slice(0, 320);
        }

        fields.push(desc);
      }

      // Emit grouped native radio buttons as clean radio-group descriptors
      for (const bucketKey of radioOrder) {
        const groupEls = radioBuckets.get(bucketKey) || [];
        if (groupEls.length === 0) continue;
        const firstEl = groupEls[0];
        const groupUid = ensureUid(firstEl);
        const groupLabel = getGroupLabelForRadios(groupEls);
        const groupOptions = groupEls.map((r) => ({
          el: r,
          label: getOptionOwnLabel(r),
          value: String(r.value || ""),
        }));
        radioGroupsByUid.set(groupUid, groupOptions);

        fields.push({
          uid: groupUid,
          label: groupLabel || groupOptions.map((o) => o.label).join(" / "),
          name: firstEl.getAttribute("name") || "",
          id: firstEl.id || "",
          placeholder: "",
          type: "radio-group",
          options: groupOptions.map((o) => o.label || o.value).filter(Boolean),
          required: groupEls.some((r) => Boolean(r.required || r.getAttribute("aria-required") === "true")),
          isEssay: false,
          surroundingText: getSurroundingText(firstEl) || undefined,
        });
      }

      // Emit checkbox groups (2+ checkboxes in a question) or single checkboxes
      for (const bucketKey of checkboxOrder) {
        const groupEls = checkboxBuckets.get(bucketKey) || [];
        if (groupEls.length === 0) continue;
        if (groupEls.length === 1) {
          const el = groupEls[0];
          const uid = ensureUid(el);
          fields.push({
            uid,
            label: getOptionOwnLabel(el) || getLabelText(el),
            name: el.getAttribute("name") || "",
            id: el.id || "",
            placeholder: "",
            type: "checkbox",
            required: Boolean(el.required || el.getAttribute("aria-required") === "true"),
            isEssay: false,
            surroundingText: getSurroundingText(el) || undefined,
          });
          continue;
        }

        const firstEl = groupEls[0];
        const groupUid = ensureUid(firstEl);
        const groupLabel = getGroupLabelForRadios(groupEls);
        const groupOptions = groupEls.map((cb) => ({
          el: cb,
          label: getOptionOwnLabel(cb),
          value: String(cb.value || ""),
        }));
        checkboxGroupsByUid.set(groupUid, groupOptions);

        fields.push({
          uid: groupUid,
          label: groupLabel || groupOptions.map((o) => o.label).join(" / "),
          name: firstEl.getAttribute("name") || "",
          id: firstEl.id || "",
          placeholder: "",
          type: "checkbox-group",
          options: groupOptions.map((o) => o.label || o.value).filter(Boolean),
          required: groupEls.some((r) => Boolean(r.required || r.getAttribute("aria-required") === "true")),
          isEssay: false,
          surroundingText: getSurroundingText(firstEl) || undefined,
        });
      }

      // Also detect ARIA [role="radiogroup"] with custom [role="radio"] buttons (e.g., HeadlessUI / Radix / PrimeVue / Angular)
      const ariaRadioGroups = querySelectorAllDeep('[role="radiogroup"]');
      for (const grp of ariaRadioGroups) {
        if (!isElementVisible(grp)) continue;
        if (grp.querySelector('input[type="radio"]')) continue; // Already handled above
        const items = Array.from(grp.querySelectorAll('[role="radio"]')).filter((item) => isElementVisible(item));
        if (items.length === 0) continue;
        const groupUid = ensureUid(grp);
        const groupLabel = getGroupLabelForRadios(items) || getLabelText(grp);
        const groupOptions = items.map((item) => ({
          el: item,
          label: getOptionOwnLabel(item),
          value: String(item.getAttribute("data-value") || item.getAttribute("value") || item.textContent || "").trim(),
        }));
        radioGroupsByUid.set(groupUid, groupOptions);

        fields.push({
          uid: groupUid,
          label: groupLabel || groupOptions.map((o) => o.label).join(" / "),
          name: grp.getAttribute("name") || grp.id || "",
          id: grp.id || "",
          placeholder: "",
          type: "radio-group",
          options: groupOptions.map((o) => o.label || o.value).filter(Boolean),
          required: grp.getAttribute("aria-required") === "true",
          isEssay: false,
          surroundingText: getSurroundingText(grp) || undefined,
        });
      }

      // Custom framework dropdowns (Angular Material, React-Select, Select2, Ant Design, Vue-Select, Choices, TomSelect, PrimeVue, ARIA comboboxes)
      const customSelects = querySelectorAllDeep(
        'mat-select, ng-select, [role="combobox"], [aria-haspopup="listbox"], .react-select__control, .select2-selection, .ant-select-selector, .p-dropdown, .vs__dropdown-toggle, .choices__inner, .ts-control, .multiselect__tags, button[aria-expanded]'
      );
      const seenCustom = new Set();
      for (const el of customSelects) {
        if (seenCustom.has(el)) continue;
        if (!isCustomDropdownElement(el) || !isElementVisible(el)) continue;
        if (el.getAttribute("aria-disabled") === "true") continue;
        // Skip nested comboboxes if parent wrapper already scraped
        if (el.closest && Array.from(seenCustom).some((prev) => prev.contains(el) || el.contains(prev))) {
          continue;
        }
        // Skip if this element wraps a visible already-scraped text input that isn't a combobox search
        const innerNativeSelect = el.querySelector && el.querySelector("select");
        if (innerNativeSelect && isElementVisible(innerNativeSelect)) continue;

        seenCustom.add(el);
        const uid = ensureUid(el);
        const label = getLabelText(el);
        const surroundingText = getSurroundingText(el);
        const backedSelect = findHiddenBackedSelect(el);
        const backedOptions = backedSelect
          ? Array.from(backedSelect.options || [])
              .map((opt) => (opt.textContent || opt.value || "").replace(/\s+/g, " ").trim())
              .filter(Boolean)
              .slice(0, 320)
          : undefined;

        fields.push({
          uid,
          label,
          name: el.getAttribute("name") || el.getAttribute("formcontrolname") || (backedSelect && backedSelect.name) || "",
          id: el.id || (backedSelect && backedSelect.id) || "",
          placeholder: el.getAttribute("placeholder") || (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60) || "",
          type: "custom-select",
          options: backedOptions && backedOptions.length > 0 ? backedOptions : undefined,
          required:
            el.getAttribute("aria-required") === "true" ||
            Boolean(backedSelect && backedSelect.required),
          isCustomSelect: true,
          isEssay: false,
          surroundingText: surroundingText || undefined,
        });
      }
    }

    const DROPZONE_BOILERPLATE_RE =
      /^(drag\s+and\s+drop.*|click\s+to\s+upload.*|drop\s+files?.*|choose\s+files?.*|browse.*|select\s+files?.*|allowed\s+format.*|maximum\s+\d+.*|cloud_upload|highlight_off|check_circle|error_outline|upload_file|attach_file|file_upload|delete|remove|en\s+cours|in\s+progress|draft|pending|mandatory|optional|submitted|missing|sent)$/i;

    function extractFileCardContext(slotEl, allSlots) {
      let bestCard = slotEl.parentElement || slotEl;
      let cur = slotEl.parentElement;
      for (let depth = 0; cur && cur !== document.body && depth < 7; depth++) {
        const containedSlots = allSlots.filter((other) => cur.contains(other));
        if (containedSlots.length > 1) break;
        bestCard = cur;
        const txt = (cur.innerText || cur.textContent || "").trim();
        const meaningfulLines = txt
          .split(/\n+/)
          .map((l) => l.replace(/\s+/g, " ").trim())
          .filter((l) => l.length >= 2 && !DROPZONE_BOILERPLATE_RE.test(l));
        if (meaningfulLines.length >= 1 && txt.length >= 18) {
          const hasHeading = cur.querySelector(
            "h1, h2, h3, h4, h5, label, strong, .title, [class*='title' i], [class*='label' i]"
          );
          if (hasHeading) break;
        }
        cur = cur.parentElement;
      }

      const rawText = (bestCard.innerText || bestCard.textContent || "").trim();
      const lines = rawText
        .split(/\n+/)
        .map((l) => l.replace(/\s+/g, " ").trim())
        .filter((l) => l.length >= 2 && !DROPZONE_BOILERPLATE_RE.test(l));

      let label = getLabelText(slotEl);
      if (!label || DROPZONE_BOILERPLATE_RE.test(label) || label.length < 2) {
        const headingCandidates = bestCard.querySelectorAll(
          "h2, h3, h4, h5, strong, .title, [class*='doc-title' i], [class*='document-title' i], [class*='field-label' i], label, [class*='label' i]"
        );
        label = "";
        for (const hEl of headingCandidates) {
          const hTxt = (hEl.textContent || "").replace(/\s+/g, " ").trim();
          if (hTxt && hTxt.length >= 2 && hTxt.length <= 160 && !DROPZONE_BOILERPLATE_RE.test(hTxt)) {
            label = hTxt;
            break;
          }
        }
        if (!label && lines.length > 0) {
          label = lines[0].slice(0, 160);
        }
      }

      const surroundingText = lines.join(" — ").slice(0, 460);
      return {
        label: (label || "").slice(0, 200),
        surroundingText: surroundingText || getSurroundingText(slotEl) || undefined,
      };
    }

    const fileEls = querySelectorAllDeep('input[type="file"]').filter((el) => !el.disabled);

    // Also detect custom drag-and-drop upload zones that do NOT wrap or sit beside an already-detected <input type="file">
    const dropzoneCandidates = querySelectorAllDeep(
      '[class*="dropzone" i], [class*="drop-zone" i], [class*="file-drop" i], [class*="upload-area" i], [class*="upload-box" i], [data-dropzone], ngx-dropzone, mat-file-upload'
    ).filter((dz) => {
      if (!isElementVisible(dz)) return false;
      if (dz.querySelector && dz.querySelector('input[type="file"]')) return false;
      // Skip if this dropzone shares a direct parent/grandparent with a native <input type="file">
      const p1 = dz.parentElement;
      const p2 = p1 && p1.parentElement;
      if (
        fileEls.some(
          (fi) =>
            dz.contains(fi) ||
            fi.contains(dz) ||
            (p1 && p1.contains(fi)) ||
            (p2 && p2.contains(fi) && fileEls.filter((x) => p2.contains(x)).length === 1)
        )
      ) {
        return false;
      }
      return true;
    });

    // Deduplicate nested dropzones
    const standaloneDropzones = dropzoneCandidates.filter(
      (dz) => !dropzoneCandidates.some((other) => other !== dz && dz.contains(other))
    );

    const allUploadSlots = [...fileEls, ...standaloneDropzones];

    for (const el of fileEls) {
      const hasFile = Boolean(el.files && el.files.length > 0);
      if (emptyFilesOnly && hasFile) {
        continue;
      }
      const uid = ensureUid(el);
      const currentFile = hasFile ? el.files[0] : null;
      const ctx = extractFileCardContext(el, allUploadSlots);
      fileInputs.push({
        uid,
        label: ctx.label,
        name: el.getAttribute("name") || "",
        id: el.id || "",
        accept: el.getAttribute("accept") || "",
        required: Boolean(el.required || el.getAttribute("aria-required") === "true"),
        hasFile,
        currentFileName: currentFile ? currentFile.name : "",
        currentFileSizeBytes: currentFile ? currentFile.size : 0,
        surroundingText: ctx.surroundingText,
      });
    }

    for (const dz of standaloneDropzones) {
      const uid = ensureUid(dz);
      dz.setAttribute("data-unihelp-dropzone", "true");
      const ctx = extractFileCardContext(dz, allUploadSlots);
      fileInputs.push({
        uid,
        label: ctx.label,
        name: dz.getAttribute("name") || "",
        id: dz.id || "",
        accept: dz.getAttribute("accept") || "",
        required: false,
        hasFile: false,
        currentFileName: "",
        currentFileSizeBytes: 0,
        surroundingText: ctx.surroundingText,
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
    const proto =
      tag === "textarea"
        ? window.HTMLTextAreaElement.prototype
        : tag === "select"
        ? window.HTMLSelectElement.prototype
        : window.HTMLInputElement.prototype;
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

  function findBestOptionFromList(items, targetValue, getText, getVal) {
    const rawWanted = String(targetValue || "").trim();
    const wantedNorm = normalizeText(rawWanted);
    if (!wantedNorm) return null;

    const isPureInt = /^\d+$/.test(rawWanted);
    const wantedInt = isPureInt ? parseInt(rawWanted, 10) : NaN;
    const wantedMonthIdx = getMonthIndex(wantedNorm);

    // 1. Exact text match
    for (const item of items) {
      const txtNorm = normalizeText(getText(item));
      if (txtNorm && txtNorm === wantedNorm) return item;
    }

    // 2. Exact value match
    if (getVal) {
      for (const item of items) {
        const valNorm = normalizeText(getVal(item));
        if (valNorm && valNorm === wantedNorm) return item;
      }
    }

    // 3. Pure integer numeric match (fixes "05" <-> "5", "01" <-> "1" for Day/Month/Year dropdowns)
    if (isPureInt && !Number.isNaN(wantedInt)) {
      for (const item of items) {
        const txt = String(getText(item) || "").trim();
        const val = getVal ? String(getVal(item) || "").trim() : "";
        if (/^\d+$/.test(txt) && parseInt(txt, 10) === wantedInt) return item;
        if (/^\d+$/.test(val) && parseInt(val, 10) === wantedInt) return item;
      }
    }

    // 4. Month number <-> Month name match (e.g. "10" <-> "October" / "Octobre" / "Oktober")
    if (wantedMonthIdx !== -1) {
      for (const item of items) {
        const txtNorm = normalizeText(getText(item));
        const valNorm = getVal ? normalizeText(getVal(item)) : "";
        if (getMonthIndex(txtNorm) === wantedMonthIdx || getMonthIndex(valNorm) === wantedMonthIdx) {
          return item;
        }
      }
    }

    // 5. Synonym match (Gender / Civility / Yes-No)
    const synGroup = findRadioSynonymGroup(wantedNorm);
    if (synGroup) {
      for (const item of items) {
        const txtNorm = normalizeText(getText(item));
        const valNorm = getVal ? normalizeText(getVal(item)) : "";
        if (synGroup.includes(txtNorm) || synGroup.includes(valNorm)) return item;
      }
    }

    // 6. Starts-with match (skip pure integers so "1" never matches "10" or "1990")
    if (!isPureInt && wantedNorm.length >= 2) {
      const startsMatches = items.filter((item) => {
        const txtNorm = normalizeText(getText(item));
        return txtNorm && (txtNorm.startsWith(wantedNorm + " ") || txtNorm.startsWith(wantedNorm + "(") || txtNorm.startsWith(wantedNorm));
      });
      if (startsMatches.length > 0) {
        startsMatches.sort((a, b) => normalizeText(getText(a)).length - normalizeText(getText(b)).length);
        return startsMatches[0];
      }
    }

    // 7. Shortest contains match (non-numeric strings >= 3 chars)
    if (!isPureInt && wantedNorm.length >= 3) {
      const containsMatches = items.filter((item) => {
        const txtNorm = normalizeText(getText(item));
        if (!txtNorm || isPlaceholderOptionText(txtNorm, getVal ? getVal(item) : "")) return false;
        return txtNorm.includes(wantedNorm) || (txtNorm.length >= 4 && wantedNorm.includes(txtNorm));
      });
      if (containsMatches.length > 0) {
        containsMatches.sort((a, b) => normalizeText(getText(a)).length - normalizeText(getText(b)).length);
        return containsMatches[0];
      }
    }

    return null;
  }

  function fireClickSequence(el) {
    try {
      el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
      el.click();
    } catch {
      try {
        el.click();
      } catch {}
    }
  }

  async function selectCustomDropdownOption(el, targetValue) {
    const rawWanted = String(targetValue || "").trim();
    if (!rawWanted) return false;
    try {
      // If backed by a hidden native <select>, try direct custom UI interaction first, then fallback to native select
      const backedSelect = findHiddenBackedSelect(el);

      fireClickSequence(el);
      if (el.focus) el.focus();
      await sleep(180);

      // Look for a searchable filter input inside the dropdown or newly opened popover
      const searchSelectors = [
        ".select2-search__field",
        ".choices__input--cloned",
        ".vs__search",
        ".p-dropdown-filter",
        ".ant-select-selection-search-input",
        ".ng-input input",
        ".ts-control input",
        'input[type="search"]',
      ].join(", ");

      const searchInput =
        (el.querySelector && el.querySelector('input:not([type="hidden"])')) ||
        querySelectorAllDeep(searchSelectors).find((inp) => isElementVisible(inp)) ||
        (document.activeElement &&
        document.activeElement.tagName &&
        document.activeElement.tagName.toLowerCase() === "input" &&
        isElementVisible(document.activeElement)
          ? document.activeElement
          : null);

      if (searchInput && searchInput !== el) {
        setNativeValue(searchInput, rawWanted);
        await sleep(220);
      }

      const optionSelectors = [
        '[role="option"]',
        "mat-option",
        ".select2-results__option",
        ".ant-select-item-option",
        ".react-select__option",
        ".p-dropdown-item",
        ".v-list-item",
        ".vs__dropdown-option",
        ".ng-option",
        ".choices__item--choice",
        ".ts-dropdown .option",
        ".multiselect__option",
        ".dropdown-item",
        "li[data-value]",
      ].join(", ");

      const visibleOptions = querySelectorAllDeep(optionSelectors).filter((opt) => isElementVisible(opt));
      const matched = findBestOptionFromList(
        visibleOptions,
        rawWanted,
        (opt) => (opt.textContent || "").replace(/\s+/g, " ").trim(),
        (opt) => opt.getAttribute("data-value") || opt.getAttribute("value") || ""
      );

      if (matched) {
        fireClickSequence(matched);
        el.style.outline = "2px solid #1E3A8A";
        el.style.outlineOffset = "1px";
        return true;
      }

      // Close open dropdown gracefully
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

      // Fallback: if this custom dropdown wraps a hidden native <select>, set it directly
      if (backedSelect) {
        const opt = findBestOptionFromList(
          Array.from(backedSelect.options || []),
          rawWanted,
          (o) => (o.textContent || "").replace(/\s+/g, " ").trim(),
          (o) => o.value || ""
        );
        if (opt) {
          opt.selected = true;
          backedSelect.selectedIndex = opt.index;
          setNativeValue(backedSelect, opt.value);
          el.style.outline = "2px solid #1E3A8A";
          el.style.outlineOffset = "1px";
          return true;
        }
      }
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

  function applyConfidenceStyle(el, mapping) {
    if (!el) return;
    const isInferred = mapping && mapping.confidence === "medium";
    if (isInferred) {
      el.style.outline = "2px solid #D97706";
      el.style.outlineOffset = "1px";
      el.dataset.unihelpOrigTitle = el.title || "";
      el.title = mapping.reason
        ? `UniHelp AI inferred (please verify): ${mapping.reason}`
        : "UniHelp AI inferred from student profile — please verify";
    } else {
      el.style.outline = "2px solid #1E3A8A";
      el.style.outlineOffset = "1px";
    }
  }

  function selectRadioGroupOption(groupUid, mapping, protectEditedFields) {
    const groupOptions = radioGroupsByUid.get(groupUid);
    if (!groupOptions || groupOptions.length === 0) return { filled: false, skipped: false };

    if (protectEditedFields) {
      const alreadyChecked = groupOptions.some(
        (o) => Boolean(o.el.checked) || o.el.getAttribute("aria-checked") === "true"
      );
      if (alreadyChecked) return { filled: false, skipped: true };
    }

    const match = findBestOptionFromList(
      groupOptions,
      mapping.value,
      (o) => o.label,
      (o) => o.value
    );
    if (!match) return { filled: false, skipped: false };

    const el = match.el;
    const isNativeRadio = el.tagName.toLowerCase() === "input" && el.type === "radio";

    for (const opt of groupOptions) {
      const optUid = ensureUid(opt.el);
      snapshotElementBeforeFill(optUid, opt.el);
    }

    if (isNativeRadio) {
      const parentLabel = el.closest ? el.closest("label") : null;
      if (parentLabel && !isElementVisible(el)) {
        fireClickSequence(parentLabel);
      } else {
        fireClickSequence(el);
      }
      if (!el.checked) {
        el.checked = true;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
      applyConfidenceStyle(parentLabel || el, mapping);
    } else {
      fireClickSequence(el);
      applyConfidenceStyle(el, mapping);
    }
    return { filled: true, skipped: false };
  }

  function selectCheckboxGroupOptions(groupUid, mapping, protectEditedFields) {
    const groupOptions = checkboxGroupsByUid.get(groupUid);
    if (!groupOptions || groupOptions.length === 0) return { filled: false, skipped: false };

    if (protectEditedFields) {
      const alreadyChecked = groupOptions.some((o) => Boolean(o.el.checked));
      if (alreadyChecked) return { filled: false, skipped: true };
    }

    const wantedParts = String(mapping.value || "")
      .split(/\s*\|\|\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (wantedParts.length === 0) return { filled: false, skipped: false };

    let tickedAny = false;
    for (const part of wantedParts) {
      const match = findBestOptionFromList(
        groupOptions,
        part,
        (o) => o.label,
        (o) => o.value
      );
      if (!match) continue;
      const el = match.el;
      snapshotElementBeforeFill(ensureUid(el), el);
      if (!el.checked) {
        const parentLabel = el.closest ? el.closest("label") : null;
        if (parentLabel && !isElementVisible(el)) {
          fireClickSequence(parentLabel);
        } else {
          fireClickSequence(el);
        }
        if (!el.checked) {
          el.checked = true;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }
      applyConfidenceStyle((el.closest && el.closest("label")) || el, mapping);
      tickedAny = true;
    }

    return { filled: tickedAny, skipped: false };
  }

  async function applyFieldMappings(fieldMappings, options = {}) {
    const protectEditedFields = Boolean(options.protectEditedFields);
    let filledCount = 0;
    let skippedProtected = 0;
    let inferredCount = 0;

    for (const mapping of fieldMappings || []) {
      const isInferred = mapping.confidence === "medium";

      // Handle grouped radio buttons (native radio groups & ARIA radiogroups)
      if (radioGroupsByUid.has(mapping.uid)) {
        const res = selectRadioGroupOption(mapping.uid, mapping, protectEditedFields);
        if (res.skipped) skippedProtected += 1;
        else if (res.filled) {
          filledCount += 1;
          if (isInferred) inferredCount += 1;
        }
        continue;
      }

      // Handle multi-option checkbox groups
      if (checkboxGroupsByUid.has(mapping.uid)) {
        const res = selectCheckboxGroupOptions(mapping.uid, mapping, protectEditedFields);
        if (res.skipped) skippedProtected += 1;
        else if (res.filled) {
          filledCount += 1;
          if (isInferred) inferredCount += 1;
        }
        continue;
      }

      const el = findElementByUid(mapping.uid);
      if (!el) continue;

      const tag = el.tagName.toLowerCase();

      // Protect manually edited or already populated inputs when toggle is ON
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
        if (tag === "select" && el.selectedIndex > 0) {
          const curOpt = el.options[el.selectedIndex];
          if (curOpt && !isPlaceholderOptionText(curOpt.textContent || "", curOpt.value)) {
            skippedProtected += 1;
            continue;
          }
        }
      }

      if (isCustomDropdownElement(el)) {
        const ok = await selectCustomDropdownOption(el, mapping.value);
        if (ok) {
          applyConfidenceStyle(el, mapping);
          filledCount += 1;
          if (isInferred) inferredCount += 1;
        }
        continue;
      }

      snapshotElementBeforeFill(mapping.uid, el);

      if (tag === "select") {
        const allOptions = Array.from(el.options || []).filter((o) => !o.disabled);
        const option = findBestOptionFromList(
          allOptions,
          mapping.value,
          (o) => (o.textContent || "").replace(/\s+/g, " ").trim(),
          (o) => o.value || ""
        );
        if (option) {
          option.selected = true;
          el.selectedIndex = option.index;
          setNativeValue(el, option.value);
          applyConfidenceStyle(el, mapping);
          filledCount += 1;
          if (isInferred) inferredCount += 1;
        }
      } else if (el.type === "checkbox" || el.type === "radio") {
        const valNorm = normalizeText(mapping.value);
        const labelNorm = normalizeText(getOptionOwnLabel(el));
        const elValNorm = normalizeText(el.value);
        const synGroup = findRadioSynonymGroup(valNorm);
        const shouldCheck =
          ["true", "yes", "1", "checked", "on"].includes(valNorm) ||
          (labelNorm && valNorm === labelNorm) ||
          (elValNorm && valNorm === elValNorm) ||
          Boolean(synGroup && (synGroup.includes(labelNorm) || synGroup.includes(elValNorm)));

        if (shouldCheck) {
          fireClickSequence(el);
          if (!el.checked) {
            el.checked = true;
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
          }
          applyConfidenceStyle((el.closest && el.closest("label")) || el, mapping);
          filledCount += 1;
          if (isInferred) inferredCount += 1;
        }
      } else {
        setNativeValue(el, String(mapping.value || ""));
        applyConfidenceStyle(el, mapping);
        filledCount += 1;
        if (isInferred) inferredCount += 1;
      }
    }
    return { filledCount, skippedProtected, inferredCount, canUndo: preFillSnapshots.size > 0 };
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
        const parentLabel = el.closest ? el.closest("label") : null;
        if (parentLabel) {
          parentLabel.style.outline = "";
          parentLabel.style.outlineOffset = "";
        }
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

  function dispatchDropFile(dropTarget, dt) {
    for (const eventName of ["dragenter", "dragover", "drop"]) {
      let evt;
      try {
        evt = new DragEvent(eventName, {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        });
      } catch {
        evt = new Event(eventName, { bubbles: true, cancelable: true });
      }
      try {
        if (!evt.dataTransfer || evt.dataTransfer.files.length === 0) {
          Object.defineProperty(evt, "dataTransfer", { value: dt });
        }
      } catch {}
      dropTarget.dispatchEvent(evt);
    }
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

    const isNativeFileInput = fileEl.tagName && fileEl.tagName.toLowerCase() === "input" && fileEl.type === "file";
    if (isNativeFileInput) {
      fileEl.files = dt.files;
      fileEl.dispatchEvent(new Event("input", { bubbles: true }));
      fileEl.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      const nestedInput = fileEl.querySelector ? fileEl.querySelector('input[type="file"]') : null;
      if (nestedInput) {
        nestedInput.files = dt.files;
        nestedInput.dispatchEvent(new Event("input", { bubbles: true }));
        nestedInput.dispatchEvent(new Event("change", { bubbles: true }));
      } else {
        dispatchDropFile(fileEl, dt);
      }
    }

    clearMissingHighlight(fileEl);
    const target = findHighlightTarget(fileEl);
    if (target) {
      target.style.outline = "2px solid #16A34A";
      target.style.outlineOffset = "2px";
    }
    return bytes.length;
  }

  function isUploadTarget(el) {
    if (!el) return false;
    if (el.tagName && el.tagName.toLowerCase() === "input" && el.type === "file") return true;
    return el.getAttribute && el.getAttribute("data-unihelp-dropzone") === "true";
  }

  function attachFiles(attachments, emptyOnly = false) {
    let attachedCount = 0;
    const attachedMeta = [];
    for (const item of attachments || []) {
      const fileEl = findElementByUid(item.uid);
      if (!isUploadTarget(fileEl)) continue;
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
    if (!isUploadTarget(fileEl)) {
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

  // Fill portal login email/username + password fields (never auto-submits, never logs secrets)
  function fillPortalCredentials(payload) {
    const username = String(payload?.username || "").trim();
    const password = String(payload?.password || "");
    if (!username && !password) {
      return { ok: false, filledUsername: false, filledPassword: false, error: "No credentials provided" };
    }

    const allInputs = querySelectorAllDeep("input").filter((el) => {
      if (!el || el.disabled || el.readOnly) return false;
      const t = (el.type || "text").toLowerCase();
      if (["hidden", "checkbox", "radio", "submit", "button", "reset", "file", "image"].includes(t)) {
        return false;
      }
      return isElementVisible(el);
    });

    // 1. Find primary visible password field (skip confirm-password fields when a primary exists)
    const passwordInputs = allInputs.filter((el) => (el.type || "").toLowerCase() === "password");
    let passwordEl = null;
    if (passwordInputs.length === 1) {
      passwordEl = passwordInputs[0];
    } else if (passwordInputs.length > 1) {
      passwordEl =
        passwordInputs.find((el) => {
          const hint = `${el.name || ""} ${el.id || ""} ${el.placeholder || ""} ${el.getAttribute("aria-label") || ""}`.toLowerCase();
          return !/confirm|repeat|retype|again|verify|wiederhol/.test(hint);
        }) || passwordInputs[0];
    }

    // 2. Find best visible login/email/username field (prefer same form as password field)
    const sameFormInputs =
      passwordEl && passwordEl.form
        ? allInputs.filter((el) => el.form === passwordEl.form && el !== passwordEl && (el.type || "").toLowerCase() !== "password")
        : [];
    const candidatePool =
      sameFormInputs.length > 0
        ? sameFormInputs
        : allInputs.filter((el) => el !== passwordEl && (el.type || "").toLowerCase() !== "password");

    const isLoginHintMatch = (el) => {
      const t = (el.type || "text").toLowerCase();
      const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
      if (t === "email" || ac === "username" || ac === "email") return 3;
      const hint = `${el.name || ""} ${el.id || ""} ${el.placeholder || ""} ${el.getAttribute("aria-label") || ""} ${typeof getLabelText === "function" ? getLabelText(el) : ""}`.toLowerCase();
      if (/search|suche|filter|captcha|code|otp|pin/.test(hint)) return -1;
      if (/e-?mail|user\s*name|userid|login|ident|account|benutzer|anmeld|courriel|identifiant|utente|applicant\s*id/.test(hint)) {
        return 2;
      }
      return t === "text" || t === "tel" ? 1 : 0;
    };

    let usernameEl = null;
    if (username && candidatePool.length > 0) {
      let bestScore = 0;
      for (const el of candidatePool) {
        const score = isLoginHintMatch(el);
        if (score > bestScore) {
          bestScore = score;
          usernameEl = el;
        }
      }
      // If we only have a generic text input, prefer the one immediately preceding the password field
      if (bestScore === 1 && passwordEl) {
        const pwIdx = allInputs.indexOf(passwordEl);
        for (let i = pwIdx - 1; i >= 0; i--) {
          const cand = allInputs[i];
          if (candidatePool.includes(cand) && isLoginHintMatch(cand) >= 1) {
            usernameEl = cand;
            break;
          }
        }
      }
    }

    let filledUsername = false;
    let filledPassword = false;

    const highlightFilled = (el) => {
      try {
        el.style.outline = "2px solid #16a34a";
        el.style.outlineOffset = "1px";
        el.style.backgroundColor = "rgba(240, 253, 244, 0.78)";
      } catch {}
    };

    if (username && usernameEl) {
      usernameEl.focus();
      setNativeValue(usernameEl, username);
      highlightFilled(usernameEl);
      filledUsername = true;
    }

    if (password && passwordEl) {
      passwordEl.focus();
      setNativeValue(passwordEl, password);
      highlightFilled(passwordEl);
      filledPassword = true;
    }

    return {
      ok: true,
      filledUsername,
      filledPassword,
      hasPasswordField: Boolean(passwordEl),
    };
  }

  // Expose unified API for multi-frame chrome.scripting.executeScript orchestration
  window.__unihelpContentApi = {
    scrapeForm,
    async applyAutoFill(payload) {
      const p = payload || {};
      const fieldResult = p.skipFields
        ? { filledCount: 0, skippedProtected: 0, inferredCount: 0, canUndo: preFillSnapshots.size > 0 }
        : await applyFieldMappings(p.fieldMappings || [], {
            protectEditedFields: Boolean(p.protectEditedFields),
          });
      const fileResult = attachFiles(p.fileAttachments || [], Boolean(p.emptyFilesOnly));
      const flaggedCount = highlightMissingDocs(p.missingDocs || []);
      return {
        ok: true,
        filledCount: fieldResult.filledCount,
        skippedProtected: fieldResult.skippedProtected,
        inferredCount: fieldResult.inferredCount || 0,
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
    fillPortalCredentials,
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

    if (message.type === "FILL_PORTAL_CREDENTIALS") {
      sendResponse(fillPortalCredentials(message));
      return true;
    }
  });
})();
