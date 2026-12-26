(() => {
  if (window.__unihelpContentInjected) return;
  window.__unihelpContentInjected = true;

  let uidCounter = 0;
  const uidToElement = new Map();
  const uidToMeta = new Map(); // uid -> fingerprint metadata for postback re-lookup
  const uidToTriggerEl = new Map(); // uid -> trigger button for lookup-picker / modal upload
  const radioGroupsByUid = new Map();
  const checkboxGroupsByUid = new Map();
  const userEditedUids = new Set();
  const preFillSnapshots = new Map();
  let lastRightClickedElement = null;
  let lastKnownFormSignature = "";
  let wizardDebounceTimer = null;

  // ==========================================
  // TEXT NORMALIZATION & MULTILINGUAL SYNONYMS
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

  const OPTION_SYNONYM_GROUPS = [
    ["male", "m", "mr", "mister", "monsieur", "herr", "signor", "sig", "sr", "senor", "man", "homme", "mannlich", "maennlich", "maschio", "masculin"],
    ["female", "f", "mrs", "ms", "miss", "madame", "mme", "mademoiselle", "mlle", "frau", "signora", "sig ra", "sra", "senora", "woman", "femme", "weiblich", "femmina", "feminin"],
    ["other", "neutral", "non binary", "non-binary", "divers", "autre", "altro", "mx", "unspecified", "keine angabe"],
    ["yes", "true", "oui", "ja", "si", "1"],
    ["no", "false", "non", "nein", "0"],
    // Common German/English academic & country synonyms (KIT / CAS Campus / HISinOne / uni-assist)
    ["germany", "deutschland", "bundesrepublik deutschland", "allemagne", "germania", "de", "deu"],
    ["pakistan", "islamische republik pakistan", "pakistanisch", "pakistani", "pk", "pak"],
    ["india", "indien", "indisch", "indian", "in", "ind"],
    ["bangladesh", "bangladesch", "bd", "bgd"],
    ["nepal", "nepalesisch", "np", "npl"],
    ["turkey", "turkei", "tuerkei", "turkiye", "tr", "tur"],
    ["egypt", "agypten", "aegypten", "eg", "egy"],
    ["saudi arabia", "saudi arabien", "saudi-arabien", "sa", "sau"],
    ["united arab emirates", "vereinigte arabische emirate", "uae", "vae", "ae"],
    ["united kingdom", "vereinigtes konigreich", "grossbritannien", "uk", "gb"],
    ["united states", "vereinigte staaten", "usa", "us"],
    ["china", "volksrepublik china", "cn", "chn"],
    ["iran", "islamische republik iran", "ir", "irn"],
    ["nigeria", "ng", "nga"],
    ["morocco", "marokko", "ma", "mar"],
    ["tunisia", "tunesien", "tn", "tun"],
    ["jordan", "jordanien", "jo", "jor"],
    ["syria", "syrien", "sy", "syr"],
    ["iraq", "irak", "iq", "irq"],
    ["afghanistan", "af", "afg"],
    ["master", "masters", "master of science", "msc", "m sc", "master an universitaten", "master an universitaeten", "masterstudium"],
    ["bachelor", "bachelors", "bachelor of science", "bsc", "b sc", "bachelor an universitaten", "bachelor an universitaeten", "bachelorstudium"],
    ["winter semester", "wintersemester", "ws", "wise", "winter"],
    ["summer semester", "sommersemester", "ss", "sose", "summer"],
    ["single", "ledig", "unmarried", "celibataire"],
    ["married", "verheiratet", "marie"],
    ["full time", "full-time", "vollzeit", "vollzeitstudium"],
    ["part time", "part-time", "teilzeit", "teilzeitstudium"],
  ];

  function getMonthIndex(norm) {
    for (let i = 0; i < MONTH_SYNONYMS.length; i++) {
      if (MONTH_SYNONYMS[i].includes(norm)) return i;
    }
    return -1;
  }

  function findOptionSynonymGroup(norm) {
    for (const grp of OPTION_SYNONYM_GROUPS) {
      if (grp.includes(norm)) return grp;
    }
    return null;
  }

  function isPlaceholderOptionText(text, value) {
    const norm = normalizeText(text);
    if (!norm) return true;
    if (
      String(value || "").trim() === "" &&
      /^(please\s+)?(select|choose|pick|day|month|year|jour|mois|annee|tag|monat|jahr|giorno|mese|anno|choisir|selectionner|bitte\s+(aus)?wahlen|seleziona|keine\s+auswahl|not\s+specified|--)/.test(
        norm
      )
    ) {
      return true;
    }
    return /^(--\s*)?(please\s+select|select\s+an?\s+option|choose|bitte\s+(aus)?wahlen|keine\s+auswahl|day|month|year|jour|mois|annee|tag|monat|jahr)(\s*--)?$/.test(
      norm
    );
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // ==========================================
  // SHADOW DOM & VISIBILITY HELPERS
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

  function findElementByUid(uid) {
    if (!uid) return null;
    const cached = uidToElement.get(uid);
    if (cached && cached.isConnected) return cached;
    const found = querySelectorAllDeep(`[data-unihelp-uid="${CSS.escape(uid)}"]`)[0] || null;
    if (found) uidToElement.set(uid, found);
    return found;
  }

  // Re-locate a DOM element after a CAS Campus / ASP.NET WebForms / JSF server PostBack replaces the node
  function findElementResilient(uid) {
    const direct = findElementByUid(uid);
    if (direct && direct.isConnected) return direct;

    const meta = uidToMeta.get(uid);
    if (!meta) return null;

    // 1. Try exact id match
    if (meta.id) {
      try {
        const byId = document.getElementById(meta.id) || querySelectorAllDeep(`#${CSS.escape(meta.id)}`)[0];
        if (byId && byId.isConnected && isElementVisible(byId)) {
          byId.setAttribute("data-unihelp-uid", uid);
          uidToElement.set(uid, byId);
          return byId;
        }
      } catch {}
    }

    // 2. Try exact name match (common in ASP.NET WebForms / CAS Campus where names stay stable across postbacks)
    if (meta.name) {
      try {
        const byName = querySelectorAllDeep(`[name="${CSS.escape(meta.name)}"]`).filter((n) => isElementVisible(n));
        if (byName.length === 1) {
          byName[0].setAttribute("data-unihelp-uid", uid);
          uidToElement.set(uid, byName[0]);
          return byName[0];
        }
      } catch {}
    }

    // 3. Match by normalized label + control family
    const targetLabel = normalizeText(meta.label || "");
    if (targetLabel && targetLabel.length >= 2) {
      const selector =
        meta.type === "select"
          ? "select"
          : meta.type === "textarea"
          ? "textarea, [contenteditable='true']"
          : meta.type === "custom-select" || meta.type === "lookup-picker"
          ? "input, select, button, [role='combobox'], [aria-haspopup], [class*='select' i], [class*='combo' i], [class*='dropdown' i], [class*='lookup' i]"
          : "input, select, textarea";
      const candidates = querySelectorAllDeep(selector).filter((el) => {
        if (!isElementVisible(el) || el.disabled) return false;
        const lbl = normalizeText(getLabelText(el));
        return lbl && lbl === targetLabel;
      });
      if (candidates.length > 0) {
        const chosen = candidates[0];
        chosen.setAttribute("data-unihelp-uid", uid);
        uidToElement.set(uid, chosen);
        if (meta.type === "lookup-picker") {
          const trig = findLookupTriggerButton(chosen);
          if (trig) uidToTriggerEl.set(uid, trig);
        }
        return chosen;
      }
    }

    return null;
  }

  // ==========================================
  // DOM QUIET & POSTBACK / LOADING WATCHER
  // ==========================================
  function isPageShowingLoadingIndicator() {
    const busySelectors = [
      '[aria-busy="true"]',
      ".loading:not(.hidden)",
      ".spinner:not(.hidden)",
      ".loader:not(.hidden)",
      ".cas-loading",
      ".cas-busy",
      ".ui-blockui",
      ".k-loading-mask",
      ".dxlpLoadingPanel",
      ".blockUI",
      ".ajax-loader",
    ].join(", ");
    try {
      const nodes = document.querySelectorAll(busySelectors);
      for (const n of nodes) {
        if (isElementVisible(n)) return true;
      }
      if (document.body) {
        const cursor = window.getComputedStyle(document.body).cursor;
        if (cursor === "wait" || cursor === "progress") return true;
      }
    } catch {}
    return false;
  }

  // Waits until DOM churn & loading spinners settle (handles CAS Campus / ASP.NET partial PostBacks cleanly)
  function waitForDomQuiet({ quietMs = 260, minWaitMs = 120, maxWaitMs = 2200 } = {}) {
    return new Promise((resolve) => {
      let mutated = false;
      let lastMutationAt = Date.now();
      const startedAt = Date.now();
      let done = false;

      const finish = () => {
        if (done) return;
        done = true;
        try {
          observer.disconnect();
        } catch {}
        clearInterval(intervalId);
        resolve({ mutated });
      };

      const observer = new MutationObserver((records) => {
        for (const rec of records) {
          // Ignore our own outline/data-unihelp attribute updates
          if (
            rec.type === "attributes" &&
            (rec.attributeName === "style" || rec.attributeName === "data-unihelp-uid" || rec.attributeName === "title")
          ) {
            continue;
          }
          mutated = true;
          lastMutationAt = Date.now();
          break;
        }
      });

      try {
        if (document.body) {
          observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["class", "disabled", "readonly", "hidden", "aria-expanded", "aria-busy", "value"],
          });
        }
      } catch {}

      const intervalId = setInterval(() => {
        const now = Date.now();
        const elapsed = now - startedAt;
        if (elapsed >= maxWaitMs) {
          finish();
          return;
        }
        if (elapsed < minWaitMs) return;
        if (isPageShowingLoadingIndicator()) {
          lastMutationAt = now;
          return;
        }
        if (now - lastMutationAt >= quietMs) {
          finish();
        }
      }, 80);
    });
  }

  // Waits for a newly visible element matching predicate (used after clicking dropdown/lookup/upload buttons)
  async function waitForNewVisibleElement(finderFn, maxWaitMs = 1500, pollMs = 90) {
    const start = Date.now();
    while (Date.now() - start < maxWaitMs) {
      const found = finderFn();
      if (found) return found;
      await sleep(pollMs);
    }
    return finderFn() || null;
  }

  // ==========================================
  // ENHANCED LABEL & TABLE-CELL EXTRACTION
  // ==========================================
  function cleanLabelCandidate(raw) {
    const txt = String(raw || "")
      .replace(/[\r\n\t]+/g, " ")
      .replace(/\s+/g, " ")
      .replace(/\s*[:*]+\s*$/, "")
      .trim();
    if (!txt || txt.length > 180) return "";
    if (/^(\*|\?|!|i|info|help|hilfe|edit|bearbeiten|search|suchen|select|auswahlen|clear|loschen|x)$/i.test(normalizeText(txt))) {
      return "";
    }
    return txt;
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

  function getTableCellLabel(el) {
    const td = el.closest ? el.closest("td") : null;
    if (!td) return "";
    const tr = td.closest("tr");
    if (!tr) return "";

    // 1. Check immediate preceding <th> or <td> in the same row (classic CAS Campus / HISinOne / ASP.NET form table)
    let prev = td.previousElementSibling;
    for (let steps = 0; prev && steps < 2; steps++) {
      if (!prev.querySelector("input, select, textarea")) {
        const txt = cleanLabelCandidate(prev.innerText || prev.textContent || "");
        if (txt && txt.length >= 2) return txt;
      }
      prev = prev.previousElementSibling;
    }

    // 2. Check column header <th> in the same table column (critical for subject/module/credit grid tables)
    const table = tr.closest("table");
    if (table) {
      const cells = Array.from(tr.children);
      const colIdx = cells.indexOf(td);
      if (colIdx >= 0) {
        const headerRow = table.querySelector("thead tr") || table.querySelector("tr");
        if (headerRow && headerRow !== tr && headerRow.children[colIdx]) {
          const colHeader = cleanLabelCandidate(headerRow.children[colIdx].innerText || headerRow.children[colIdx].textContent || "");
          // Also include the first cell of the current row as row context if available
          const rowLead =
            colIdx > 0 && cells[0] && !cells[0].querySelector("input, select, textarea")
              ? cleanLabelCandidate(cells[0].innerText || cells[0].textContent || "")
              : "";
          if (colHeader && rowLead && colHeader !== rowLead) {
            return `${rowLead} — ${colHeader}`.slice(0, 180);
          }
          if (colHeader) return colHeader;
        }
      }
    }

    return "";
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

    const tableLbl = getTableCellLabel(first);
    if (tableLbl && !optionTexts.has(normalizeText(tableLbl))) {
      return tableLbl;
    }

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
        if (explicit && explicit.textContent) {
          const t = cleanLabelCandidate(explicit.textContent);
          if (t) parts.push(t);
        }
      } catch {}
    }
    const parentLabel = el.closest ? el.closest("label") : null;
    if (parentLabel && parentLabel.textContent) {
      const clone = parentLabel.cloneNode(true);
      clone.querySelectorAll("select, option, input, textarea, button").forEach((n) => n.remove());
      const txt = cleanLabelCandidate(clone.textContent);
      if (txt && !parts.includes(txt)) parts.push(txt);
    }
    const ariaLabel = cleanLabelCandidate(el.getAttribute("aria-label"));
    if (ariaLabel && !parts.includes(ariaLabel)) parts.push(ariaLabel);

    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy && rootNode && rootNode.getElementById) {
      const ids = labelledBy.split(/\s+/).filter(Boolean);
      for (const id of ids) {
        const ref = rootNode.getElementById(id) || document.getElementById(id);
        if (ref && ref.textContent) {
          const txt = cleanLabelCandidate(ref.textContent);
          if (txt && !parts.includes(txt)) parts.push(txt);
        }
      }
    }

    // Definition list (<dt>Label</dt><dd><input></dd>) — common on German portals
    if (parts.length === 0 && el.closest) {
      const dd = el.closest("dd");
      if (dd && dd.previousElementSibling && dd.previousElementSibling.tagName.toLowerCase() === "dt") {
        const dtTxt = cleanLabelCandidate(dd.previousElementSibling.innerText || dd.previousElementSibling.textContent);
        if (dtTxt) parts.push(dtTxt);
      }
    }

    // Table cell sibling / column header (CAS Campus, HISinOne, ASP.NET WebForms)
    if (parts.length === 0) {
      const tableLbl = getTableCellLabel(el);
      if (tableLbl) parts.push(tableLbl);
    }

    // Form container heading/label
    if (parts.length === 0 && el.closest) {
      const container = el.closest(
        "mat-form-field, .form-group, .form-field, .field, .ant-form-item, .mb-4, .mb-3, .row, .form-row, .cas-field, .fieldRow, fieldset, tr, li, section, div"
      );
      if (container) {
        const heading = container.querySelector(
          "label, mat-label, legend, h3, h4, strong, .label, .field-label, .form-label, .control-label, .ant-form-item-label, [class*='label' i], [class*='caption' i]"
        );
        if (heading && heading !== el && !el.contains(heading) && !heading.contains(el) && heading.textContent) {
          const txt = cleanLabelCandidate(heading.textContent);
          if (txt) parts.push(txt);
        }
      }
    }

    // Preceding sibling element label (e.g. <span>Geburtsdatum</span> <input ...>)
    if (parts.length === 0) {
      let prev = el.previousElementSibling;
      for (let i = 0; prev && i < 2; i++) {
        if (!prev.querySelector("input, select, textarea")) {
          const txt = cleanLabelCandidate(prev.innerText || prev.textContent);
          if (txt) {
            parts.push(txt);
            break;
          }
        }
        prev = prev.previousElementSibling;
      }
    }

    // Outer parent wrapper label
    if (parts.length === 0 && el.parentElement && el.parentElement.parentElement) {
      const outer = el.parentElement.parentElement;
      const heading = outer.querySelector(
        ":scope > label, :scope > legend, :scope > .label, :scope > .form-label, :scope > .field-label, :scope > span, :scope > p, :scope > div:first-child"
      );
      if (heading && heading !== el && !heading.contains(el) && !heading.querySelector("input, select, textarea")) {
        const txt = cleanLabelCandidate(heading.innerText || heading.textContent);
        if (txt && txt.length <= 120) parts.push(txt);
      }
    }

    // Fallback to title / data-label attribute
    if (parts.length === 0) {
      const titleAttr = cleanLabelCandidate(el.getAttribute("title") || el.getAttribute("data-label"));
      if (titleAttr) parts.push(titleAttr);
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
      "mat-form-field, .form-group, .form-field, .field, .question, .ant-form-item, .form-row, .row, fieldset, tr, li, section, div"
    );
    if (!container) return "";
    const raw = (container.innerText || container.textContent || "").replace(/\s+/g, " ").trim();
    return raw.slice(0, 420);
  }

  function detectFormatHint(el, label, placeholder, surroundingText) {
    const hay = `${placeholder || ""} ${label || ""} ${surroundingText || ""} ${el.getAttribute("title") || ""} ${el.getAttribute("pattern") || ""}`;
    if (/\b(tt\.mm\.jjjj|dd\.mm\.yyyy|\d{2}\.\d{2}\.\d{4})\b/i.test(hay)) return "DD.MM.YYYY";
    if (/\b(dd\/mm\/yyyy|\d{2}\/\d{2}\/\d{4})\b/i.test(hay)) return "DD/MM/YYYY";
    if (/\b(mm\/dd\/yyyy)\b/i.test(hay)) return "MM/DD/YYYY";
    if (/\b(yyyy-mm-dd|jjjj-mm-tt)\b/i.test(hay)) return "YYYY-MM-DD";
    if (/\b(mm\.yyyy|mm\.jjjj)\b/i.test(hay)) return "MM.YYYY";
    if (/\b(mm\/yyyy)\b/i.test(hay)) return "MM/YYYY";
    if (/\b([1-4],[0-9]|note|durchschnittsnote|abschlussnote|hzb-?note)\b/i.test(hay) && isGermanPortalContext()) {
      return "GERMAN_DECIMAL_COMMA";
    }
    return "";
  }

  function isGermanPortalContext() {
    const host = (window.location.hostname || "").toLowerCase();
    const lang = (document.documentElement.lang || "").toLowerCase();
    if (host.endsWith(".de") || host.includes("kit.edu") || host.includes("uni-assist") || host.includes("hisinone")) {
      return true;
    }
    if (lang.startsWith("de")) return true;
    const title = (document.title || "").toLowerCase();
    return /bewerbung|studium|hochschule|universit[äa]t|campus|immatrikulation|zulassung/.test(title);
  }

  function isLikelyEssayPrompt(el, label, placeholder, surroundingText) {
    const tag = el.tagName.toLowerCase();
    const maxLen = el.maxLength && el.maxLength > 0 ? el.maxLength : 0;
    const hay = `${label} ${placeholder} ${surroundingText}`.toLowerCase();

    if (
      /^(street|address|home address|mailing address|postal|residential|permanent address|anschrift|adresse|straße|strasse|indirizzo)$/i.test(
        label.trim()
      )
    ) {
      return false;
    }

    const essayKeywords =
      /motivation|why\s+(do\s+you|this|choose|study|apply)|statement\s+of\s+purpose|personal\s+statement|career\s+goal|future\s+plan|research\s+(interest|proposal|summary|experience)|describe\s+your|explain\s+why|briefly\s+describe|elaborate|essay|cover\s+letter|purpose\s+of\s+(visit|stay|travel|study)|motivationsschreiben|studienziel|begründung|motivazione|lettre\s+de\s+motivation|objectif|projektbeschreibung|thesis\s+abstract|additional\s+information|tell\s+us\s+about/i;

    if (tag === "textarea") {
      if (/\b(address|street|anschrift|adresse|straße|strasse|indirizzo)\b/i.test(label) && !essayKeywords.test(hay)) {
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
      ".cas-header",
      ".breadcrumb",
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
  // CUSTOM DROPDOWN & ENTERPRISE LOOKUP PICKER DETECTION
  // ==========================================
  function isCustomDropdownElement(el) {
    if (!el || !el.tagName) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === "select" || tag === "input" || tag === "textarea") return false;
    if (tag === "mat-select" || tag === "ng-select") return true;
    const role = (el.getAttribute("role") || "").toLowerCase();
    if (role === "combobox" || role === "listbox") return true;
    const hasPopup = (el.getAttribute("aria-haspopup") || "").toLowerCase();
    if (hasPopup === "listbox" || hasPopup === "menu" || hasPopup === "dialog") {
      // Avoid top navigation menu buttons
      if (el.closest("nav, header, [role='menubar'], [role='navigation']")) return false;
      return true;
    }
    const cls = typeof el.className === "string" ? el.className : "";
    if (
      /react-select__control|select2-selection|ant-select-selector|p-dropdown|ui-selectonemenu|k-dropdown|k-picker|dxeButtonEdit|cas-combobox|cas-dropdown|cas-select|v-select__slot|vs__dropdown-toggle|ng-select-container|choices__inner|ts-control|ss-main|multiselect__tags|bootstrap-select/i.test(
        cls
      )
    ) {
      return true;
    }
    if (tag === "button" && el.getAttribute("aria-expanded") !== null) {
      if (el.closest("nav, header, [role='menubar'], [role='navigation']")) return false;
      const txt = normalizeText(el.textContent || "");
      if (
        /^(please\s+select|select|choose|choisir|selectionner|bitte\s+(aus)?wahlen|auswahlen|seleziona|keine\s+auswahl|--\s*please\s+select\s*--)$/.test(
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
      customEl.closest(".choices, .select2, .ui-selectonemenu, .bootstrap-select, .form-group, .form-field, .field, td, div") ||
      customEl.parentElement;
    if (!container) return null;
    const sel = container.querySelector("select");
    if (sel && sel.options && sel.options.length > 1) return sel;
    return null;
  }

  // Detect adjacent picker/lookup trigger button next to a readonly or combobox input (CAS Campus, HISinOne, DevExpress, SAP)
  function findLookupTriggerButton(inputEl) {
    if (!inputEl || !inputEl.parentElement) return null;
    const wrapper = inputEl.closest("td, .input-group, .form-field, .form-group, .cas-lookup, .cas-field, .dxeButtonEdit, div") || inputEl.parentElement;
    if (!wrapper) return null;

    const triggerCandidates = Array.from(
      wrapper.querySelectorAll("button, a, input[type='button'], input[type='image'], span[role='button'], [onclick], [class*='btn' i], [class*='trigger' i], [class*='arrow' i], [class*='picker' i], [class*='lookup' i], [class*='search' i], [class*='select' i]")
    ).filter((btn) => {
      if (btn === inputEl || btn.contains(inputEl) || inputEl.contains(btn)) return false;
      if (!isElementVisible(btn)) return false;
      if (btn.disabled) return false;
      const txt = normalizeText(btn.textContent || btn.getAttribute("title") || btn.getAttribute("aria-label") || btn.getAttribute("alt") || btn.value || "");
      const cls = typeof btn.className === "string" ? btn.className.toLowerCase() : "";
      if (/clear|reset|remove|delete|loschen|entfernen|cancel|abbrechen|help|hilfe|info/.test(`${txt} ${cls}`)) {
        return false;
      }
      if (
        /select|choose|pick|search|lookup|browse|open|auswahl|auswahlen|suchen|waehlen|wahlen|dropdown|\.\.\.|▼|▾|🔍/.test(
          `${txt} ${cls}`
        ) ||
        btn.getAttribute("aria-haspopup") ||
        btn.getAttribute("onclick") ||
        /icon|glyph|fa-search|fa-caret|fa-chevron|arrow|trigger|picker|lookup|combo|select/.test(cls)
      ) {
        return true;
      }
      return false;
    });

    // Only accept a trigger that belongs closely to this input (not a form-wide Save/Next button)
    const inputsInWrapper = wrapper.querySelectorAll("input:not([type='hidden']):not([type='button']):not([type='submit'])").length;
    if (inputsInWrapper <= 2 && triggerCandidates.length > 0) {
      return triggerCandidates[0];
    }
    return null;
  }

  function isInteractiveReadonlyLookup(el) {
    if (!el || !el.readOnly || el.disabled) return false;
    const t = (el.type || "text").toLowerCase();
    if (!["text", "search", ""].includes(t)) return false;
    if (el.getAttribute("role") === "combobox" || el.getAttribute("aria-haspopup")) return true;
    if (el.getAttribute("onclick")) return true;
    const cls = typeof el.className === "string" ? el.className.toLowerCase() : "";
    if (/select|combo|lookup|picker|dropdown|autocomplete|datepicker/.test(cls)) return true;
    return Boolean(findLookupTriggerButton(el));
  }

  // ==========================================
  // MODAL UPLOAD ROW TRIGGER DETECTION (KIT / CAS CAMPUS)
  // ==========================================
  const MODAL_UPLOAD_BTN_RE =
    /^(upload|hochladen|datei\s*(hochladen|hinzufugen|auswahlen|beifugen)|dokument\s*(hochladen|hinzufugen)|add\s*(file|document|attachment)|attach(\s*file)?|choose\s*file|select\s*file|new\s*upload|nachweis\s*hochladen|\+\s*(upload|add|hochladen))$/i;

  function findModalUploadTriggers(existingFileInputs) {
    const triggers = [];
    const seen = new Set();
    const candidates = querySelectorAllDeep(
      "button, a[role='button'], a.btn, a[onclick], a[href^='javascript'], input[type='button'], input[type='submit'], [role='button']"
    );

    for (const btn of candidates) {
      if (seen.has(btn) || !isElementVisible(btn) || btn.disabled) continue;
      if (btn.closest("nav, header, footer")) continue;

      const rawLabel = (
        btn.textContent ||
        btn.value ||
        btn.getAttribute("title") ||
        btn.getAttribute("aria-label") ||
        ""
      )
        .replace(/\s+/g, " ")
        .trim();
      const norm = normalizeText(rawLabel);
      if (!norm || norm.length > 48) continue;
      if (!MODAL_UPLOAD_BTN_RE.test(norm)) continue;

      // Skip if this row/card already exposes a native <input type="file">
      const row = btn.closest("tr, li, .document-row, .upload-row, .card, .panel, .cas-row, .form-group, section") || btn.parentElement;
      if (row && existingFileInputs.some((fi) => row.contains(fi))) {
        continue;
      }

      // Extract the document name from this table row or card
      let docLabel = "";
      let surrounding = "";
      if (row) {
        const clone = row.cloneNode(true);
        clone.querySelectorAll("button, input, select, script, style").forEach((n) => n.remove());
        const rowLines = (clone.innerText || clone.textContent || "")
          .split(/\n+/)
          .map((l) => l.replace(/\s+/g, " ").trim())
          .filter((l) => l.length >= 2 && !MODAL_UPLOAD_BTN_RE.test(normalizeText(l)));

        const rowHeading = row.querySelector("h2, h3, h4, h5, strong, .title, [class*='doc' i], [class*='name' i], td:first-child, th");
        if (rowHeading && !rowHeading.contains(btn)) {
          docLabel = cleanLabelCandidate(rowHeading.innerText || rowHeading.textContent || "");
        }
        if (!docLabel && rowLines.length > 0) {
          docLabel = rowLines[0].slice(0, 160);
        }
        surrounding = rowLines.join(" — ").slice(0, 420);
      }

      // Skip generic upload buttons that aren't associated with any document slot context
      if (!docLabel && !/document|dokument|nachweis|certificate|zeugnis|transcript|passport|cv|lebenslauf|upload|pdf/i.test(surrounding + " " + document.title)) {
        continue;
      }

      seen.add(btn);
      triggers.push({
        el: btn,
        label: docLabel || rawLabel || "Document Upload",
        surroundingText: surrounding || rawLabel,
      });
    }

    return triggers;
  }

  // ==========================================
  // FORM SCRAPER
  // ==========================================
  function scrapeForm(options = {}) {
    const emptyFilesOnly = Boolean(options.emptyFilesOnly);
    const fields = [];
    const fileInputs = [];
    radioGroupsByUid.clear();
    checkboxGroupsByUid.clear();

    if (!emptyFilesOnly) {
      const fieldEls = querySelectorAllDeep("input, select, textarea, [contenteditable='true']");
      const radioBuckets = new Map();
      const radioOrder = [];
      const checkboxBuckets = new Map();
      const checkboxOrder = [];

      for (const el of fieldEls) {
        const tag = el.tagName.toLowerCase();
        const isEditableDiv = el.isContentEditable && tag !== "input" && tag !== "textarea";
        const rawType = isEditableDiv
          ? "textarea"
          : (el.getAttribute("type") || (tag === "textarea" ? "textarea" : tag === "select" ? "select" : "text")).toLowerCase();

        if (
          rawType === "file" ||
          rawType === "hidden" ||
          rawType === "submit" ||
          rawType === "button" ||
          rawType === "reset" ||
          rawType === "image" ||
          rawType === "password" ||
          el.disabled
        ) {
          continue;
        }

        // Check readonly: skip truly locked fields, BUT keep interactive lookup/picker readonly inputs!
        let isLookupPicker = false;
        let lookupTrigger = null;
        if (el.readOnly) {
          if (isInteractiveReadonlyLookup(el)) {
            isLookupPicker = true;
            lookupTrigger = findLookupTriggerButton(el);
          } else {
            continue;
          }
        } else if (tag === "input" && (rawType === "text" || rawType === "search")) {
          // Even editable inputs on CAS Campus / DevExpress can have an adjacent lookup trigger button
          const trig = findLookupTriggerButton(el);
          if (trig) {
            isLookupPicker = true;
            lookupTrigger = trig;
          }
        }

        if (rawType === "radio") {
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

        if (rawType === "checkbox") {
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
        const placeholder = el.getAttribute("placeholder") || "";
        const surroundingText = getSurroundingText(el);
        const formatHint = detectFormatHint(el, label, placeholder, surroundingText);
        const maxLength = el.maxLength && el.maxLength > 0 && el.maxLength < 50000 ? el.maxLength : undefined;
        const isEssay = !isLookupPicker && isLikelyEssayPrompt(el, label, placeholder, surroundingText);
        const finalType = isLookupPicker ? "lookup-picker" : rawType;

        if (lookupTrigger) {
          uidToTriggerEl.set(uid, lookupTrigger);
        }

        const desc = {
          uid,
          label,
          name: el.getAttribute("name") || "",
          id: el.id || "",
          placeholder,
          type: finalType,
          required: Boolean(el.required || el.getAttribute("aria-required") === "true"),
          isEssay,
          surroundingText: surroundingText || undefined,
        };
        if (formatHint) desc.formatHint = formatHint;
        if (maxLength) desc.maxLength = maxLength;

        if (tag === "select") {
          const allOpts = Array.from(el.options || []);
          if (!desc.placeholder && allOpts.length > 0) {
            const firstTxt = (allOpts[0].textContent || "").trim();
            if (isPlaceholderOptionText(firstTxt, allOpts[0].value)) {
              desc.placeholder = firstTxt;
            }
          }
          desc.options = allOpts
            .map((opt) => (opt.textContent || opt.value || "").replace(/\s+/g, " ").trim())
            .filter(Boolean)
            .slice(0, 320);
        }

        uidToMeta.set(uid, {
          id: desc.id,
          name: desc.name,
          label: desc.label,
          type: desc.type,
          formatHint,
          surroundingText,
        });

        fields.push(desc);
      }

      // Native radio groups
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
        uidToMeta.set(groupUid, {
          id: firstEl.id || "",
          name: firstEl.getAttribute("name") || "",
          label: groupLabel,
          type: "radio-group",
        });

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

      // Checkbox groups & single checkboxes
      for (const bucketKey of checkboxOrder) {
        const groupEls = checkboxBuckets.get(bucketKey) || [];
        if (groupEls.length === 0) continue;
        if (groupEls.length === 1) {
          const el = groupEls[0];
          const uid = ensureUid(el);
          const lbl = getOptionOwnLabel(el) || getLabelText(el);
          uidToMeta.set(uid, { id: el.id || "", name: el.getAttribute("name") || "", label: lbl, type: "checkbox" });
          fields.push({
            uid,
            label: lbl,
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
        uidToMeta.set(groupUid, {
          id: firstEl.id || "",
          name: firstEl.getAttribute("name") || "",
          label: groupLabel,
          type: "checkbox-group",
        });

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

      // ARIA [role="radiogroup"]
      const ariaRadioGroups = querySelectorAllDeep('[role="radiogroup"]');
      for (const grp of ariaRadioGroups) {
        if (!isElementVisible(grp)) continue;
        if (grp.querySelector('input[type="radio"]')) continue;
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
        uidToMeta.set(groupUid, { id: grp.id || "", name: grp.getAttribute("name") || "", label: groupLabel, type: "radio-group" });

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

      // Custom framework & enterprise dropdowns (Angular, React, Select2, Ant, PrimeFaces, Kendo, DevExpress, CAS Campus, ARIA)
      const customSelects = querySelectorAllDeep(
        'mat-select, ng-select, [role="combobox"], [aria-haspopup="listbox"], .react-select__control, .select2-selection, .ant-select-selector, .p-dropdown, .ui-selectonemenu, .k-dropdown, .k-picker, .dxeButtonEdit, .cas-combobox, .cas-dropdown, .cas-select, .vs__dropdown-toggle, .choices__inner, .ts-control, .multiselect__tags, button[aria-expanded]'
      );
      const seenCustom = new Set();
      for (const el of customSelects) {
        if (seenCustom.has(el)) continue;
        if (!isCustomDropdownElement(el) || !isElementVisible(el)) continue;
        if (el.getAttribute("aria-disabled") === "true") continue;
        if (el.closest && Array.from(seenCustom).some((prev) => prev.contains(el) || el.contains(prev))) {
          continue;
        }
        const innerNativeSelect = el.querySelector && el.querySelector("select");
        if (innerNativeSelect && isElementVisible(innerNativeSelect)) continue;
        // Skip if this wrapper already contains a scraped visible lookup-picker input
        const innerInput = el.querySelector && el.querySelector("input[data-unihelp-uid]");
        if (innerInput && isElementVisible(innerInput)) continue;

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

        uidToMeta.set(uid, {
          id: el.id || (backedSelect && backedSelect.id) || "",
          name: el.getAttribute("name") || el.getAttribute("formcontrolname") || (backedSelect && backedSelect.name) || "",
          label,
          type: "custom-select",
          surroundingText,
        });

        fields.push({
          uid,
          label,
          name: el.getAttribute("name") || el.getAttribute("formcontrolname") || (backedSelect && backedSelect.name) || "",
          id: el.id || (backedSelect && backedSelect.id) || "",
          placeholder: el.getAttribute("placeholder") || (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60) || "",
          type: "custom-select",
          options: backedOptions && backedOptions.length > 0 ? backedOptions : undefined,
          required: el.getAttribute("aria-required") === "true" || Boolean(backedSelect && backedSelect.required),
          isCustomSelect: true,
          isEssay: false,
          surroundingText: surroundingText || undefined,
        });
      }
    }

    // ==========================================
    // FILE INPUTS, DROPZONES & MODAL UPLOAD BUTTONS
    // ==========================================
    const DROPZONE_BOILERPLATE_RE =
      /^(drag\s+and\s+drop.*|click\s+to\s+upload.*|drop\s+files?.*|choose\s+files?.*|browse.*|select\s+files?.*|allowed\s+format.*|maximum\s+\d+.*|cloud_upload|highlight_off|check_circle|error_outline|upload_file|attach_file|file_upload|delete|remove|en\s+cours|in\s+progress|draft|pending|mandatory|optional|submitted|missing|sent|hochladen|datei\s+auswahlen)$/i;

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
            "h1, h2, h3, h4, h5, label, strong, .title, [class*='title' i], [class*='label' i], td:first-child"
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
          "h2, h3, h4, h5, strong, .title, [class*='doc-title' i], [class*='document-title' i], [class*='field-label' i], label, [class*='label' i], td:first-child"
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

    const dropzoneCandidates = querySelectorAllDeep(
      '[class*="dropzone" i], [class*="drop-zone" i], [class*="file-drop" i], [class*="upload-area" i], [class*="upload-box" i], [data-dropzone], ngx-dropzone, mat-file-upload'
    ).filter((dz) => {
      if (!isElementVisible(dz)) return false;
      if (dz.querySelector && dz.querySelector('input[type="file"]')) return false;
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

    const standaloneDropzones = dropzoneCandidates.filter(
      (dz) => !dropzoneCandidates.some((other) => other !== dz && dz.contains(other))
    );

    const modalTriggers = findModalUploadTriggers(fileEls);
    const allUploadSlots = [...fileEls, ...standaloneDropzones, ...modalTriggers.map((t) => t.el)];

    for (const el of fileEls) {
      const hasFile = Boolean(el.files && el.files.length > 0);
      if (emptyFilesOnly && hasFile) continue;
      const uid = ensureUid(el);
      const currentFile = hasFile ? el.files[0] : null;
      const ctx = extractFileCardContext(el, allUploadSlots);
      uidToMeta.set(uid, { id: el.id || "", name: el.getAttribute("name") || "", label: ctx.label, type: "file" });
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
      uidToMeta.set(uid, { id: dz.id || "", name: dz.getAttribute("name") || "", label: ctx.label, type: "dropzone" });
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

    for (const trig of modalTriggers) {
      const uid = ensureUid(trig.el);
      trig.el.setAttribute("data-unihelp-modal-upload", "true");
      uidToTriggerEl.set(uid, trig.el);
      uidToMeta.set(uid, {
        id: trig.el.id || "",
        name: trig.el.getAttribute("name") || "",
        label: trig.label,
        type: "modal-upload",
      });
      fileInputs.push({
        uid,
        label: trig.label,
        name: trig.el.getAttribute("name") || "",
        id: trig.el.id || "",
        accept: ".pdf",
        required: false,
        hasFile: false,
        isModalUploadTrigger: true,
        currentFileName: "",
        currentFileSizeBytes: 0,
        surroundingText: trig.surroundingText,
      });
    }

    const nextStepCandidate = findSafeNextStepButton();
    const editModeCandidate = fields.length === 0 ? findSafeEditUnlockButton() : null;

    lastKnownFormSignature = `${fields.length}:${fileInputs.length}:${window.location.href}`;

    return {
      pageUrl: window.location.href,
      pageTitle: document.title || "",
      programHeading: extractProgramHeading(),
      fields,
      fileInputs,
      hasSafeNextStep: Boolean(nextStepCandidate),
      nextStepLabel: nextStepCandidate ? (nextStepCandidate.textContent || nextStepCandidate.value || "").replace(/\s+/g, " ").trim().slice(0, 50) : "",
      hasEditUnlockButton: Boolean(editModeCandidate),
    };
  }

  // ==========================================
  // SAFE WIZARD NAVIGATION & EDIT UNLOCK HELPERS
  // ==========================================
  const FORBIDDEN_FINAL_SUBMIT_RE =
    /submit\s*(final|application|form|order|now)|final\s*submit|antrag\s*(verbindlich\s*)?(absenden|einreichen)|bewerbung\s*(verbindlich\s*)?(absenden|einreichen|abschlie[ßs]en)|verbindlich|send\s*application|complete\s*application|pay\s*now|bezahlen|delete|remove|cancel|abbrechen|loschen|l[öo]schen|withdraw|zur[üu]ckziehen|logout|abmelden|sign\s*out/i;

  const SAFE_NEXT_STEP_RE =
    /^(next(\s*step|\s*page)?|continue|save\s*(&|and)\s*(continue|next|proceed)|proceed|weiter(\s*zum\s*n[äa]chsten\s*schritt)?|n[äa]chster?\s*(schritt|seite)|speichern\s*(und|&)\s*weiter|fortfahren|suivant|continuer|avanti|prosegui|siguiente|continuar)(\s*[→›»>])?$/i;

  const SAFE_EDIT_UNLOCK_RE =
    /^(edit|bearbeiten|[äa]ndern|daten\s*(bearbeiten|[äa]ndern)|angaben\s*(bearbeiten|[äa]ndern)|change\s*data|modifier|modifica)$/i;

  function findSafeNextStepButton() {
    const candidates = querySelectorAllDeep(
      "button, input[type='submit'], input[type='button'], a[role='button'], a.btn, a.button"
    );
    let best = null;
    for (const el of candidates) {
      if (!isElementVisible(el) || el.disabled) continue;
      if (el.closest("nav, header, [role='navigation'], .pagination")) continue;
      const txt = (el.textContent || el.value || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
      if (!txt || txt.length > 60) continue;
      if (FORBIDDEN_FINAL_SUBMIT_RE.test(txt)) continue;
      if (SAFE_NEXT_STEP_RE.test(txt)) {
        best = el;
      }
    }
    return best;
  }

  function findSafeEditUnlockButton() {
    const candidates = querySelectorAllDeep(
      "button, input[type='button'], input[type='submit'], a[role='button'], a.btn, a[onclick]"
    );
    for (const el of candidates) {
      if (!isElementVisible(el) || el.disabled) continue;
      if (el.closest("nav, header, footer")) continue;
      const txt = (el.textContent || el.value || el.getAttribute("aria-label") || el.getAttribute("title") || "")
        .replace(/\s+/g, " ")
        .trim();
      if (!txt || txt.length > 42) continue;
      if (FORBIDDEN_FINAL_SUBMIT_RE.test(txt)) continue;
      if (SAFE_EDIT_UNLOCK_RE.test(txt)) return el;
    }
    return null;
  }

  async function clickSafeNextStep() {
    const btn = findSafeNextStepButton();
    if (!btn) {
      return { ok: false, reason: "No safe Next / Continue button found on this page." };
    }
    const label = (btn.textContent || btn.value || "Next").replace(/\s+/g, " ").trim();
    try {
      btn.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch {}
    await sleep(120);
    fireClickSequence(btn);
    await waitForDomQuiet({ quietMs: 380, minWaitMs: 350, maxWaitMs: 2600 });
    return { ok: true, clickedLabel: label };
  }

  async function unlockReadOnlyEditMode() {
    const btn = findSafeEditUnlockButton();
    if (!btn) return { unlocked: false };
    fireClickSequence(btn);
    await waitForDomQuiet({ quietMs: 350, minWaitMs: 250, maxWaitMs: 2400 });
    return { unlocked: true };
  }

  // ==========================================
  // HIGHLIGHTS & FORMATTING ADAPTERS
  // ==========================================
  function findHighlightTarget(fileInput) {
    if (isElementVisible(fileInput)) return fileInput;
    const parentLabel = fileInput.closest("label");
    if (parentLabel && isElementVisible(parentLabel)) return parentLabel;
    const wrapper = fileInput.closest(".dropzone, .upload-box, .file-upload, tr, div, td");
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
      const fileEl = findElementResilient(item.uid);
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

  // Adapt date & German decimal formats automatically based on input type, placeholder, and portal locale
  function adaptValueForField(el, rawValue, meta) {
    let val = String(rawValue ?? "").trim();
    if (!val) return val;

    const tag = el.tagName.toLowerCase();
    const inputType = (el.getAttribute("type") || "text").toLowerCase();
    const formatHint = meta?.formatHint || detectFormatHint(el, meta?.label || "", el.getAttribute("placeholder") || "", meta?.surroundingText || "");

    // Native HTML <input type="date"> ALWAYS requires YYYY-MM-DD
    if (tag === "input" && inputType === "date") {
      const dmy = val.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
      if (dmy) {
        return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
      }
      return val;
    }

    // Text date input on German portals (KIT / CAS Campus / HISinOne / uni-assist): YYYY-MM-DD -> DD.MM.YYYY
    if (tag === "input" && (inputType === "text" || inputType === "tel")) {
      const iso = val.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (iso) {
        if (formatHint === "DD.MM.YYYY" || (!formatHint && isGermanPortalContext())) {
          return `${iso[3]}.${iso[2]}.${iso[1]}`;
        }
        if (formatHint === "DD/MM/YYYY") {
          return `${iso[3]}/${iso[2]}/${iso[1]}`;
        }
        if (formatHint === "MM/DD/YYYY") {
          return `${iso[2]}/${iso[3]}/${iso[1]}`;
        }
      }

      // German decimal comma for grade/GPA inputs (e.g. 1.8 -> 1,8) when portal hints German decimal
      if (formatHint === "GERMAN_DECIMAL_COMMA" && /^\d+\.\d{1,2}$/.test(val)) {
        return val.replace(".", ",");
      }
    }

    return val;
  }

  function setNativeValue(el, value) {
    const tag = el.tagName.toLowerCase();
    try {
      el.focus();
    } catch {}

    if (el.isContentEditable && tag !== "input" && tag !== "textarea") {
      el.textContent = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.dispatchEvent(new Event("blur", { bubbles: true }));
      return;
    }

    const proto =
      tag === "textarea"
        ? window.HTMLTextAreaElement.prototype
        : tag === "select"
        ? window.HTMLSelectElement.prototype
        : window.HTMLInputElement.prototype;
    const nativeSetter = Object.getOwnPropertyDescriptor(proto, "value")?.set;

    try {
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    } catch {}

    if (nativeSetter) {
      nativeSetter.call(el, value);
    } else {
      el.value = value;
    }

    el.dispatchEvent(new Event("input", { bubbles: true }));
    try {
      el.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
    } catch {}
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
    el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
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

    // 3. Pure integer numeric match
    if (isPureInt && !Number.isNaN(wantedInt)) {
      for (const item of items) {
        const txt = String(getText(item) || "").trim();
        const val = getVal ? String(getVal(item) || "").trim() : "";
        if (/^\d+$/.test(txt) && parseInt(txt, 10) === wantedInt) return item;
        if (/^\d+$/.test(val) && parseInt(val, 10) === wantedInt) return item;
      }
    }

    // 4. Month number <-> Month name match
    if (wantedMonthIdx !== -1) {
      for (const item of items) {
        const txtNorm = normalizeText(getText(item));
        const valNorm = getVal ? normalizeText(getVal(item)) : "";
        if (getMonthIndex(txtNorm) === wantedMonthIdx || getMonthIndex(valNorm) === wantedMonthIdx) {
          return item;
        }
      }
    }

    // 5. Synonym match (Gender, Yes/No, German/English countries, Master/Bachelor, Semesters)
    const synGroup = findOptionSynonymGroup(wantedNorm);
    if (synGroup) {
      for (const item of items) {
        const txtNorm = normalizeText(getText(item));
        const valNorm = getVal ? normalizeText(getVal(item)) : "";
        if (synGroup.includes(txtNorm) || synGroup.includes(valNorm)) return item;
      }
      // Partial synonym containment (e.g. "Master an Universitäten (M.Sc.)")
      for (const item of items) {
        const txtNorm = normalizeText(getText(item));
        if (!txtNorm || isPlaceholderOptionText(txtNorm, getVal ? getVal(item) : "")) continue;
        if (synGroup.some((syn) => syn.length >= 4 && txtNorm.includes(syn))) {
          return item;
        }
      }
    }

    // 6. Starts-with match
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

    // 7. Shortest contains match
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

    // 8. Token overlap match (e.g. "Computer Science" matching "Informatik / Computer Science (M.Sc.)")
    if (!isPureInt && wantedNorm.includes(" ")) {
      const wantedTokens = wantedNorm.split(/\s+/).filter((w) => w.length >= 3);
      if (wantedTokens.length >= 2) {
        let bestItem = null;
        let bestScore = 0;
        for (const item of items) {
          const txtNorm = normalizeText(getText(item));
          if (!txtNorm || isPlaceholderOptionText(txtNorm, getVal ? getVal(item) : "")) continue;
          const hits = wantedTokens.filter((tok) => txtNorm.includes(tok)).length;
          const score = hits / wantedTokens.length;
          if (score >= 0.65 && score > bestScore) {
            bestScore = score;
            bestItem = item;
          }
        }
        if (bestItem) return bestItem;
      }
    }

    return null;
  }

  function fireClickSequence(el) {
    if (!el) return;
    try {
      el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
      el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true }));
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
      el.click();
    } catch {
      try {
        el.click();
      } catch {}
    }
  }

  // ==========================================
  // MODAL / POPUP / CUSTOM DROPDOWN AUTOMATION
  // ==========================================
  const OPEN_OVERLAY_SELECTORS = [
    '[role="dialog"]',
    '[role="listbox"]',
    ".modal.show",
    ".modal.in",
    ".ui-dialog",
    ".ui-selectonemenu-panel",
    ".k-window",
    ".k-animation-container",
    ".dxeDropDownWindow",
    ".dxpc-mainDiv",
    ".cas-dialog",
    ".cas-popup",
    ".cas-dropdown-menu",
    ".cdk-overlay-pane",
    ".select2-dropdown",
    ".ant-select-dropdown",
    ".p-dropdown-panel",
    ".dropdown-menu.show",
    '[class*="popup" i]',
    '[class*="dialog" i]',
    '[class*="popover" i]',
    '[class*="overlay" i]',
    '[class*="listbox" i]',
  ].join(", ");

  const OPTION_ITEM_SELECTORS = [
    '[role="option"]',
    '[role="menuitem"]',
    '[role="row"]',
    "mat-option",
    ".select2-results__option",
    ".ant-select-item-option",
    ".react-select__option",
    ".p-dropdown-item",
    ".ui-selectonemenu-item",
    ".k-item",
    ".k-list-item",
    ".dxeListBoxItem",
    ".v-list-item",
    ".vs__dropdown-option",
    ".ng-option",
    ".choices__item--choice",
    ".ts-dropdown .option",
    ".multiselect__option",
    ".dropdown-item",
    "li[data-value]",
    "li",
    "tbody tr",
  ].join(", ");

  function findNewlyOpenedContainer(beforeVisibleSet) {
    const overlays = querySelectorAllDeep(OPEN_OVERLAY_SELECTORS).filter((n) => isElementVisible(n));
    for (let i = overlays.length - 1; i >= 0; i--) {
      if (!beforeVisibleSet.has(overlays[i])) return overlays[i];
    }
    return overlays[overlays.length - 1] || null;
  }

  function findSearchInputInOverlay(overlay, excludeEl) {
    const searchSelectors = [
      ".select2-search__field",
      ".choices__input--cloned",
      ".vs__search",
      ".p-dropdown-filter",
      ".ui-selectonemenu-filter",
      ".ant-select-selection-search-input",
      ".ng-input input",
      ".ts-control input",
      'input[type="search"]',
      'input[type="text"]',
    ].join(", ");

    const scope = overlay || document;
    const inputs = querySelectorAllDeep(searchSelectors, scope).filter(
      (inp) => inp !== excludeEl && isElementVisible(inp) && !inp.disabled && !inp.readOnly
    );
    if (inputs.length > 0) return inputs[0];

    if (
      document.activeElement &&
      document.activeElement !== excludeEl &&
      document.activeElement.tagName &&
      document.activeElement.tagName.toLowerCase() === "input" &&
      isElementVisible(document.activeElement)
    ) {
      return document.activeElement;
    }
    return null;
  }

  function findModalConfirmButton(overlay) {
    if (!overlay) return null;
    const btns = Array.from(overlay.querySelectorAll("button, input[type='button'], input[type='submit'], a[role='button']")).filter(
      (b) => isElementVisible(b) && !b.disabled
    );
    for (const b of btns) {
      const txt = normalizeText(b.textContent || b.value || b.getAttribute("aria-label") || "");
      if (/^(ok|select|apply|confirm|choose|ubernehmen|uebernehmen|auswahlen|auswaehlen|speichern|save|bestatigen|bestaetigen)$/.test(txt)) {
        return b;
      }
    }
    return null;
  }

  function findModalCloseButton(overlay) {
    if (!overlay) return null;
    const btns = Array.from(overlay.querySelectorAll("button, a[role='button'], [class*='close' i]")).filter((b) =>
      isElementVisible(b)
    );
    for (const b of btns) {
      const txt = normalizeText(b.textContent || b.getAttribute("aria-label") || b.getAttribute("title") || "");
      if (/^(close|cancel|schliessen|schließen|abbrechen|x|×)$/.test(txt)) return b;
    }
    return null;
  }

  async function selectFromOpenedOverlay(overlay, triggerOrFieldEl, targetValue) {
    const rawWanted = String(targetValue || "").trim();
    if (!rawWanted) return false;

    const searchInput = findSearchInputInOverlay(overlay, triggerOrFieldEl);
    if (searchInput) {
      setNativeValue(searchInput, rawWanted);
      // If there's a Search / Suchen button inside the lookup modal, click it!
      if (overlay) {
        const searchBtn = Array.from(overlay.querySelectorAll("button, input[type='submit'], input[type='button']")).find((b) => {
          if (!isElementVisible(b) || b.disabled) return false;
          const t = normalizeText(b.textContent || b.value || b.getAttribute("title") || "");
          return /^(search|suchen|filter|filtern|find|finden)$/.test(t);
        });
        if (searchBtn) {
          fireClickSequence(searchBtn);
        } else {
          try {
            searchInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }));
          } catch {}
        }
      }
      await waitForDomQuiet({ quietMs: 260, minWaitMs: 220, maxWaitMs: 1400 });
    }

    const searchScope = overlay || document;
    const visibleOptions = querySelectorAllDeep(OPTION_ITEM_SELECTORS, searchScope).filter((opt) => {
      if (!isElementVisible(opt)) return false;
      if (opt === triggerOrFieldEl) return false;
      if (opt.tagName.toLowerCase() === "tr" && opt.closest("thead")) return false;
      if (opt.querySelector("th")) return false;
      const txt = (opt.textContent || "").replace(/\s+/g, " ").trim();
      return txt.length > 0 && txt.length <= 220;
    });

    const matched = findBestOptionFromList(
      visibleOptions,
      rawWanted,
      (opt) => (opt.textContent || "").replace(/\s+/g, " ").trim(),
      (opt) => opt.getAttribute("data-value") || opt.getAttribute("value") || ""
    );

    if (matched) {
      // If matched row contains a radio/checkbox or clickable link/cell, click that inner control too
      const clickableInner =
        matched.querySelector("input[type='radio'], input[type='checkbox'], a, button") || matched;
      fireClickSequence(clickableInner);
      if (clickableInner !== matched) {
        fireClickSequence(matched);
      }
      await sleep(180);

      // If a lookup modal stayed open with an "OK / Apply / Übernehmen" button, click it!
      if (overlay && overlay.isConnected && isElementVisible(overlay)) {
        const confirmBtn = findModalConfirmButton(overlay);
        if (confirmBtn) {
          fireClickSequence(confirmBtn);
        } else if (matched.tagName.toLowerCase() === "tr") {
          // Some CAS Campus / desktop-style lookup grids select on double-click
          try {
            matched.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
          } catch {}
        }
      }
      await waitForDomQuiet({ quietMs: 240, minWaitMs: 140, maxWaitMs: 1600 });
      return true;
    }

    return false;
  }

  async function selectCustomDropdownOption(el, targetValue) {
    const rawWanted = String(targetValue || "").trim();
    if (!rawWanted) return false;
    try {
      const backedSelect = findHiddenBackedSelect(el);
      const beforeOverlays = new Set(querySelectorAllDeep(OPEN_OVERLAY_SELECTORS).filter((n) => isElementVisible(n)));

      try {
        el.scrollIntoView({ behavior: "instant", block: "center" });
      } catch {}
      fireClickSequence(el);
      if (el.focus) el.focus();
      await waitForDomQuiet({ quietMs: 180, minWaitMs: 160, maxWaitMs: 900 });

      const overlay = findNewlyOpenedContainer(beforeOverlays);
      const ok = await selectFromOpenedOverlay(overlay, el, rawWanted);
      if (ok) return true;

      // Close open dropdown gracefully
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      if (overlay && isElementVisible(overlay)) {
        const closeBtn = findModalCloseButton(overlay);
        if (closeBtn) fireClickSequence(closeBtn);
      }

      // Fallback: hidden native <select>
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
          return true;
        }
      }
      return false;
    } catch {
      return false;
    }
  }

  async function selectLookupPopupOption(el, uid, targetValue) {
    const rawWanted = String(targetValue || "").trim();
    if (!rawWanted) return false;
    try {
      const trigger = (uidToTriggerEl.get(uid) && uidToTriggerEl.get(uid).isConnected ? uidToTriggerEl.get(uid) : null) || findLookupTriggerButton(el) || el;
      const beforeOverlays = new Set(querySelectorAllDeep(OPEN_OVERLAY_SELECTORS).filter((n) => isElementVisible(n)));

      try {
        trigger.scrollIntoView({ behavior: "instant", block: "center" });
      } catch {}

      // If input itself is editable (autocomplete combo), type first and see if a suggestion list appears
      if (!el.readOnly && el.tagName.toLowerCase() === "input") {
        setNativeValue(el, rawWanted);
        await waitForDomQuiet({ quietMs: 220, minWaitMs: 180, maxWaitMs: 900 });
        const autoOverlay = findNewlyOpenedContainer(beforeOverlays);
        if (autoOverlay) {
          const picked = await selectFromOpenedOverlay(autoOverlay, el, rawWanted);
          if (picked) return true;
        }
      }

      // Open the lookup modal / picker button
      fireClickSequence(trigger);
      await waitForDomQuiet({ quietMs: 240, minWaitMs: 220, maxWaitMs: 1500 });

      const overlay = findNewlyOpenedContainer(beforeOverlays);
      if (overlay) {
        const picked = await selectFromOpenedOverlay(overlay, el, rawWanted);
        if (picked) return true;

        // Close modal gracefully if no match
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        const closeBtn = findModalCloseButton(overlay);
        if (closeBtn) fireClickSequence(closeBtn);
      }

      // If input wasn't readonly and already has our typed value, treat as filled
      if (!el.readOnly && String(el.value || "").trim().length > 0) {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  // ==========================================
  // SNAPSHOTS, RADIO/CHECKBOX & POSTBACK-SAFE FILL ENGINE
  // ==========================================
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
    if (!el || !el.isConnected) return;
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
        (o) => o.el.isConnected && (Boolean(o.el.checked) || o.el.getAttribute("aria-checked") === "true")
      );
      if (alreadyChecked) return { filled: false, skipped: true };
    }

    const match = findBestOptionFromList(
      groupOptions.filter((o) => o.el && o.el.isConnected),
      mapping.value,
      (o) => o.label,
      (o) => o.value
    );
    if (!match) return { filled: false, skipped: false };

    const el = match.el;
    const isNativeRadio = el.tagName.toLowerCase() === "input" && el.type === "radio";

    for (const opt of groupOptions) {
      if (opt.el && opt.el.isConnected) {
        snapshotElementBeforeFill(ensureUid(opt.el), opt.el);
      }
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
      const alreadyChecked = groupOptions.some((o) => o.el.isConnected && Boolean(o.el.checked));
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
        groupOptions.filter((o) => o.el && o.el.isConnected),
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

  // Fill cascading controls (selects, custom dropdowns, lookup pickers, radio groups) BEFORE plain text inputs
  // so CAS Campus / WebForms server PostBacks never wipe out text fields!
  function sortMappingsForPostbackSafety(mappings) {
    const getPriority = (m) => {
      const meta = uidToMeta.get(m.uid);
      const t = meta?.type || "";
      const lbl = normalizeText(meta?.label || "");
      // Highest priority: top-level controlling selectors (semester, degree, country, nationality, program, HZB)
      if (["select", "custom-select", "lookup-picker", "radio-group"].includes(t)) {
        if (/semester|degree|abschluss|country|land|staat|nationality|program|studiengang|hzb|prior|previous|vorstudium|type|art/.test(lbl)) {
          return 1;
        }
        return 2;
      }
      if (t === "checkbox" || t === "checkbox-group") return 3;
      return 4;
    };
    return [...(mappings || [])].sort((a, b) => getPriority(a) - getPriority(b));
  }

  function countVisibleEmptyEditableFields() {
    const els = querySelectorAllDeep("input:not([type='hidden']):not([type='submit']):not([type='button']):not([type='file']):not([type='password']), select, textarea");
    let count = 0;
    for (const el of els) {
      if (!isElementVisible(el) || el.disabled) continue;
      if (el.readOnly && !isInteractiveReadonlyLookup(el)) continue;
      const tag = el.tagName.toLowerCase();
      if (tag === "select") {
        const opt = el.options[el.selectedIndex];
        if (!opt || isPlaceholderOptionText(opt.textContent || "", opt.value)) count += 1;
      } else if (el.type === "radio" || el.type === "checkbox") {
        continue;
      } else if (!String(el.value || "").trim()) {
        count += 1;
      }
    }
    return count;
  }

  async function applyFieldMappings(fieldMappings, options = {}) {
    const protectEditedFields = Boolean(options.protectEditedFields);
    const ordered = sortMappingsForPostbackSafety(fieldMappings);
    const initialFieldCount = querySelectorAllDeep("input:not([type='hidden']), select, textarea").filter((e) => isElementVisible(e)).length;

    let filledCount = 0;
    let skippedProtected = 0;
    let inferredCount = 0;
    let anyDomMutated = false;

    for (const mapping of ordered) {
      const isInferred = mapping.confidence === "medium";
      const meta = uidToMeta.get(mapping.uid);

      // 1. Grouped radio buttons
      if (radioGroupsByUid.has(mapping.uid)) {
        const res = selectRadioGroupOption(mapping.uid, mapping, protectEditedFields);
        if (res.skipped) skippedProtected += 1;
        else if (res.filled) {
          filledCount += 1;
          if (isInferred) inferredCount += 1;
          const q = await waitForDomQuiet({ quietMs: 220, minWaitMs: 120, maxWaitMs: 1400 });
          if (q.mutated) anyDomMutated = true;
        }
        continue;
      }

      // 2. Checkbox groups
      if (checkboxGroupsByUid.has(mapping.uid)) {
        const res = selectCheckboxGroupOptions(mapping.uid, mapping, protectEditedFields);
        if (res.skipped) skippedProtected += 1;
        else if (res.filled) {
          filledCount += 1;
          if (isInferred) inferredCount += 1;
        }
        continue;
      }

      // Re-locate element resiliently in case an earlier dropdown triggered a server PostBack!
      const el = findElementResilient(mapping.uid);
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

      // 3. Enterprise lookup-picker (readonly/input + search popup button)
      if (meta?.type === "lookup-picker") {
        snapshotElementBeforeFill(mapping.uid, el);
        const ok = await selectLookupPopupOption(el, mapping.uid, mapping.value);
        if (ok) {
          const freshEl = findElementResilient(mapping.uid) || el;
          applyConfidenceStyle(freshEl, mapping);
          filledCount += 1;
          if (isInferred) inferredCount += 1;
          const q = await waitForDomQuiet({ quietMs: 240, minWaitMs: 120, maxWaitMs: 1600 });
          if (q.mutated) anyDomMutated = true;
        }
        continue;
      }

      // 4. Custom framework / enterprise dropdown
      if (isCustomDropdownElement(el)) {
        const ok = await selectCustomDropdownOption(el, mapping.value);
        if (ok) {
          const freshEl = findElementResilient(mapping.uid) || el;
          applyConfidenceStyle(freshEl, mapping);
          filledCount += 1;
          if (isInferred) inferredCount += 1;
          const q = await waitForDomQuiet({ quietMs: 240, minWaitMs: 120, maxWaitMs: 1600 });
          if (q.mutated) anyDomMutated = true;
        }
        continue;
      }

      snapshotElementBeforeFill(mapping.uid, el);

      // 5. Native <select> (with PostBack quiet wait!)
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
          // Wait for CAS Campus / WebForms / dynamic country-state PostBack to settle
          const q = await waitForDomQuiet({ quietMs: 240, minWaitMs: 140, maxWaitMs: 1800 });
          if (q.mutated) anyDomMutated = true;
        }
      } else if (el.type === "checkbox" || el.type === "radio") {
        const valNorm = normalizeText(mapping.value);
        const labelNorm = normalizeText(getOptionOwnLabel(el));
        const elValNorm = normalizeText(el.value);
        const synGroup = findOptionSynonymGroup(valNorm);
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
        const adaptedValue = adaptValueForField(el, mapping.value, meta);
        setNativeValue(el, adaptedValue);
        applyConfidenceStyle(el, mapping);
        filledCount += 1;
        if (isInferred) inferredCount += 1;
      }
    }

    const finalFieldCount = querySelectorAllDeep("input:not([type='hidden']), select, textarea").filter((e) => isElementVisible(e)).length;
    const remainingEmptyCount = countVisibleEmptyEditableFields();

    return {
      filledCount,
      skippedProtected,
      inferredCount,
      canUndo: preFillSnapshots.size > 0,
      domMutated: anyDomMutated || finalFieldCount > initialFieldCount,
      newFieldsAppeared: Math.max(0, finalFieldCount - initialFieldCount),
      remainingEmptyCount,
    };
  }

  function undoAutoFill() {
    let restoredCount = 0;
    for (const [uid, snap] of preFillSnapshots.entries()) {
      const el = findElementResilient(uid);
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
    const el = findElementResilient(uid);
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

  // ==========================================
  // ASYNC FILE ATTACHMENT (NATIVE + DROPZONE + MODAL UPLOAD BUTTONS)
  // ==========================================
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

  function buildDataTransferForItem(item) {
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
    return { dt, byteLength: bytes.length };
  }

  async function attachViaModalUploadTrigger(triggerEl, item) {
    const { dt, byteLength } = buildDataTransferForItem(item);
    const beforeFileInputs = new Set(querySelectorAllDeep('input[type="file"]'));
    const beforeOverlays = new Set(querySelectorAllDeep(OPEN_OVERLAY_SELECTORS).filter((n) => isElementVisible(n)));

    try {
      triggerEl.scrollIntoView({ behavior: "instant", block: "center" });
    } catch {}
    fireClickSequence(triggerEl);

    // Wait for modal or newly revealed <input type="file"> to appear
    const fileInput = await waitForNewVisibleElement(() => {
      const current = querySelectorAllDeep('input[type="file"]').filter((fi) => !fi.disabled);
      const brandNew = current.find((fi) => !beforeFileInputs.has(fi));
      if (brandNew) return brandNew;
      const newOverlay = findNewlyOpenedContainer(beforeOverlays);
      if (newOverlay) {
        const inside = newOverlay.querySelector('input[type="file"]:not([disabled])');
        if (inside) return inside;
      }
      return null;
    }, 1800, 100);

    if (!fileInput) {
      throw new Error("Could not find file input after clicking Upload button.");
    }

    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event("input", { bubbles: true }));
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    await sleep(220);

    // If an upload modal opened with a safe Save/Upload/Confirm button (NOT final application submit), click it!
    const modal = fileInput.closest('[role="dialog"], .modal, .ui-dialog, .k-window, .cas-dialog, .cas-popup') || findNewlyOpenedContainer(beforeOverlays);
    if (modal && isElementVisible(modal)) {
      const confirmBtn = Array.from(
        modal.querySelectorAll("button, input[type='submit'], input[type='button']")
      ).find((b) => {
        if (!isElementVisible(b) || b.disabled) return false;
        const t = normalizeText(b.textContent || b.value || b.getAttribute("aria-label") || "");
        if (FORBIDDEN_FINAL_SUBMIT_RE.test(t)) return false;
        return /^(upload|hochladen|save|speichern|ok|confirm|bestatigen|ubernehmen|uebernehmen|attach|hinzufugen|add)$/.test(t);
      });
      if (confirmBtn) {
        fireClickSequence(confirmBtn);
      }
    }

    await waitForDomQuiet({ quietMs: 320, minWaitMs: 220, maxWaitMs: 2400 });

    clearMissingHighlight(triggerEl);
    const target = findHighlightTarget(triggerEl);
    if (target && target.isConnected) {
      target.style.outline = "2px solid #16A34A";
      target.style.outlineOffset = "2px";
    }
    return byteLength;
  }

  async function attachSingleFileToInput(fileEl, item) {
    if (fileEl.getAttribute && fileEl.getAttribute("data-unihelp-modal-upload") === "true") {
      return await attachViaModalUploadTrigger(fileEl, item);
    }

    const { dt, byteLength } = buildDataTransferForItem(item);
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
    await waitForDomQuiet({ quietMs: 220, minWaitMs: 120, maxWaitMs: 1400 });
    return byteLength;
  }

  function isUploadTarget(el) {
    if (!el) return false;
    if (el.tagName && el.tagName.toLowerCase() === "input" && el.type === "file") return true;
    return (
      (el.getAttribute && el.getAttribute("data-unihelp-dropzone") === "true") ||
      (el.getAttribute && el.getAttribute("data-unihelp-modal-upload") === "true")
    );
  }

  async function attachFiles(attachments, emptyOnly = false) {
    let attachedCount = 0;
    const attachedMeta = [];
    for (const item of attachments || []) {
      const fileEl = findElementResilient(item.uid);
      if (!isUploadTarget(fileEl)) continue;
      if (emptyOnly && fileEl.files && fileEl.files.length > 0) continue;

      try {
        const byteLength = await attachSingleFileToInput(fileEl, item);
        attachedCount += 1;
        attachedMeta.push({ uid: item.uid, fileName: item.fileName, byteLength });
      } catch (err) {
        console.warn("[UniHelp] Failed to attach file to input:", item.uid, err);
      }
    }
    return { attachedCount, attachedMeta };
  }

  async function attachManualFile(item) {
    const fileEl = findElementResilient(item?.uid);
    if (!isUploadTarget(fileEl)) {
      return { ok: false, error: "File upload slot not found on page." };
    }
    try {
      const byteLength = await attachSingleFileToInput(fileEl, item);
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

  // Multi-Step SPA / PostBack Wizard Detection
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

  // ==========================================
  // SMART PORTAL LOGIN FILL (HANDLES KIT DUAL-LOGIN SCREENS)
  // ==========================================
  function fillPortalCredentials(payload) {
    const username = String(payload?.username || "").trim();
    const password = String(payload?.password || "");
    if (!username && !password) {
      return { ok: false, filledUsername: false, filledPassword: false, error: "No credentials provided" };
    }

    const isEmailUsername = username.includes("@");

    const allInputs = querySelectorAllDeep("input").filter((el) => {
      if (!el || el.disabled || el.readOnly) return false;
      const t = (el.type || "text").toLowerCase();
      if (["hidden", "checkbox", "radio", "submit", "button", "reset", "file", "image"].includes(t)) {
        return false;
      }
      return isElementVisible(el);
    });

    // 1. Score password fields: skip confirm-password, and prefer Applicant/External form over Staff/SSO when username is an email
    const passwordInputs = allInputs.filter((el) => (el.type || "").toLowerCase() === "password");
    let passwordEl = null;
    if (passwordInputs.length === 1) {
      passwordEl = passwordInputs[0];
    } else if (passwordInputs.length > 1) {
      let bestPwScore = -99;
      for (const el of passwordInputs) {
        const hint = `${el.name || ""} ${el.id || ""} ${el.placeholder || ""} ${el.getAttribute("aria-label") || ""} ${getSurroundingText(el)}`.toLowerCase();
        let score = 0;
        if (/confirm|repeat|retype|again|verify|wiederhol/.test(hint)) score -= 10;
        if (isEmailUsername && /applicant|bewerber|already\s*applied|bereits\s*beworben|external|extern|e-?mail/.test(hint)) score += 5;
        if (isEmailUsername && /shibboleth|sso|staff|mitarbeiter|kit-?account|matrikel/.test(hint)) score -= 3;
        if (score > bestPwScore) {
          bestPwScore = score;
          passwordEl = el;
        }
      }
      if (!passwordEl) passwordEl = passwordInputs[0];
    }

    // 2. Find best visible login/email/username field (prefer same form as selected password field)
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
      const hint = `${el.name || ""} ${el.id || ""} ${el.placeholder || ""} ${el.getAttribute("aria-label") || ""} ${getLabelText(el)}`.toLowerCase();
      if (/search|suche|filter|captcha|code|otp|pin/.test(hint)) return -1;
      if (t === "email" || ac === "email") return 4;
      if (ac === "username") return 3;
      if (/e-?mail|user\s*name|userid|login|ident|account|benutzer|anmeld|courriel|identifiant|utente|applicant\s*id|bewerber/.test(hint)) {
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
        ? { filledCount: 0, skippedProtected: 0, inferredCount: 0, canUndo: preFillSnapshots.size > 0, domMutated: false, newFieldsAppeared: 0, remainingEmptyCount: 0 }
        : await applyFieldMappings(p.fieldMappings || [], {
            protectEditedFields: Boolean(p.protectEditedFields),
          });
      const fileResult = await attachFiles(p.fileAttachments || [], Boolean(p.emptyFilesOnly));
      const flaggedCount = highlightMissingDocs(p.missingDocs || []);
      return {
        ok: true,
        filledCount: fieldResult.filledCount,
        skippedProtected: fieldResult.skippedProtected,
        inferredCount: fieldResult.inferredCount || 0,
        canUndo: fieldResult.canUndo,
        domMutated: Boolean(fieldResult.domMutated),
        newFieldsAppeared: fieldResult.newFieldsAppeared || 0,
        remainingEmptyCount: fieldResult.remainingEmptyCount || 0,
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
    clickSafeNextStep,
    unlockReadOnlyEditMode,
  };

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
      attachManualFile(message)
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ ok: false, error: err?.message || "Attach failed" }));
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

    if (message.type === "CLICK_SAFE_NEXT_STEP") {
      clickSafeNextStep()
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ ok: false, reason: err?.message || "Failed to advance" }));
      return true;
    }
  });
})();
