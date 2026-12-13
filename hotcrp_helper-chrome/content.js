// == HotCRP Helper Extension ==
// Author: Giovanni Apruzzese
// Description: Automatically sets comment visibility, displays review word counts, and shows a "suggested recommendation" on HotCRP.
// Version: 36
// Last update: 2026-12-13
// ======================

// flags to prevent repeated execution of functions

let alreadyCheckedPriobid = false;
let commentStatsInjected = false;
let wordCountInitialized = false;
let reviewerSummaryCommentsInitialized = false;



// ===== WORD COUNT (and INJECTION) =====

(function () {
  "use strict";

  const TARGET_DATA_RF = [
"ImpReaAcc", "LimAdd", "ConSugImpPap", "ConSugImp", "ReaNotAcc", "QueForThe", "ComEthMat", "OpeSciCom", "AddComAut", "ComPC", // Specific of USENIX SEC 26
    "PapSum", "Wea", "Str", "DetComAut", "ComAut", "MaiReaAcc", "MaiReaRej", // Common to other HotCRP instances
      "CorVerJus", "DegChaJus", "RelMotJus", "PerOpiExp", "AnyOthCon", "OveRecSum", "QueAutThe", "FurComSug",  //  AsiaCCS'26
      "StrReaAcc", "WeaReaRej", "ConComAut", "AreAddAut", "DesAnyEth", "ConAddDur", "OpeSciCom.2", // CCS'26
      "ComExpMet", "ComNovInt", "ComTecSou", "EthCon", "ComWriQua", // SaTML'27
      "TecCorCom", "SciConCom", "PreCom", "QueTexReb" // S&P '27
  ];


  const LLM_WORDS = ["commendable", "innovative", "meticulous", "intricate", "notable",
    "versatile", "noteworthy", "invaluable", "pivotal", "potent",
    "fresh", "ingenious", "cogent", "ongoing", "tangible",
    "profound", "methodical", "laudable", "lucid", "appreciable",
    "fascinating", "adaptable", "admirable", "refreshing", "proficient",
    "intriguing", "thoughtful", "credible", "exceptional", "digestible",
    "prevalent", "interpretative", "remarkable", "seamless", "economical",
    "proactive", "interdisciplinary", "sustainable", "optimizable", "comprehensive",
    "vital", "pragmatic", "comprehensible", "unique", "fuller",
    "authentic", "foundational", "distinctive", "pertinent", "valuable",
    "invasive", "speedy", "inherent", "considerable", "holistic",
    "insightful", "operational", "substantial", "compelling", "technological",
    "beneficial", "excellent", "keen", "cultural", "unauthorized",
    "strategic", "expansive", "prospective", "vivid", "consequential",
    "manageable", "unprecedented", "inclusive", "asymmetrical", "cohesive",
    "replicable", "quicker", "defensive", "wider", "imaginative",
    "traditional", "competent", "contentious", "widespread", "environmental",
    "instrumental", "substantive", "creative", "academic", "sizeable",
    "extant", "demonstrable", "prudent", "practicable", "signatory",
    "continental", "unnoticed", "automotive", "minimalistic", "intelligent", // from https://arxiv.org/pdf/2403.07183?
    "ablation", "audit-", "collaps-", "why", "frozen", "matter-", // from here onward, they are from Giovanni's own investigation
    "evidence", "defect", "corpora", "confound", "synthesis", "2x2", "2×2", "prescript-",
    "control-", "pair-", "substantial-", "sufficient-", "strengthen-", "affect-",
    "narrow-", "versus", "explicitly", "stronger", "remain-", "clearer", "establish-"];

  const LLM_SYMBOLS = ["–", "≥", "≤", "≠", "→", "←", "", "", "~", "≈"]; // "…", "”", "“", "«", "»", "‘", "’", "‹", "›" I have omitted these because MAC users and/or users of certain layouts may use these, too---which can lead to false positives.

  const getWordCount = (text) => {
    return text.trim().split(/\s+/).filter(Boolean).length;
  };

  // const injectWordCount = (reviewCard, wordCount) => {
  //   const header = reviewCard.querySelector(".revcard-header-name");
  //   if (!header || header.querySelector(".word-count-tag")) return;
  //
  //   const span = document.createElement("span");
  //   span.className = "word-count-tag";
  //   span.textContent = ` (${wordCount} words)`;
  //   span.style.color = "blue";
  //   span.style.fontWeight = "normal";
  //   span.style.fontSize = "0.9em";
  //   header.appendChild(span);
  // };

  const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const llmWordPatterns = LLM_WORDS.map(word => {
    if (word.endsWith("-")) return escapeRegex(word.slice(0, -1)) + "\\w*";
    return escapeRegex(word);
  });
  const REVIEW_COUNTS = [
    { key: "authors", label: "Authors", pattern: /\bauthors?\b/gi, color: "#fde68a" },
    { key: "em-dashes", label: "Em dashes", pattern: /—/g, color: "#ddd6fe" },
    { key: "ai-symbols", label: "AI symbols", pattern: new RegExp(LLM_SYMBOLS.map(escapeRegex).join("|"), "g"), color: "#bae6fd" },
    { key: "ai-words", label: "AI words", pattern: new RegExp(`\\b(?:${llmWordPatterns.join("|")})\\b`, "gi"), color: "#bbf7d0" }
  ];

  // Keep inline formatting within a match, but separate paragraphs and line breaks.
  function mapReviewText(textBlocks) {
    const nodes = [];
    let text = "";
    const visit = node => {
      if (node.nodeType === Node.TEXT_NODE && node.length) {
        const start = text.length;
        text += node.data;
        nodes.push({ node, start, end: text.length });
      } else if (node.nodeType === Node.ELEMENT_NODE && !node.matches("script, style, template, [hidden], .hidden")) {
        const boundary = node.matches("blockquote, br, dd, div, dt, figcaption, h1, h2, h3, h4, h5, h6, hr, li, p, pre, td, th");
        if (boundary) text += "\n";
        node.childNodes.forEach(visit);
        if (boundary) text += "\n";
      }
    };
    for (const block of textBlocks) {
      visit(block);
      text += "\n";
    }
    return { text, nodes };
  }

  function makeReviewHighlightRanges(matches, nodes) {
    let index = 0;
    return matches.map(match => {
      while (match.index >= nodes[index].end) index++;
      const start = nodes[index];
      const endOffset = match.index + match[0].length;
      while (endOffset > nodes[index].end) index++;
      const end = nodes[index];
      const range = document.createRange();
      range.setStart(start.node, match.index - start.start);
      range.setEnd(end.node, endOffset - end.start);
      return range;
    });
  }

  let reviewHighlightStylesAdded = false;
  function addReviewHighlightStyles() {
    if (reviewHighlightStylesAdded) return;
    const style = new CSSStyleSheet();
    style.replaceSync(REVIEW_COUNTS.map(({ key, color }) =>
      `::highlight(hotcrp-helper-${key}) { background-color: ${color}; color: #1f2328; }`).join("\n"));
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, style];
    reviewHighlightStylesAdded = true;
  }

  function injectReviewCounts(header, textBlocks) {
    const { text, nodes } = mapReviewText(textBlocks);
    const extraInfo = document.createElement("div");
    extraInfo.className = "extra-count-info";
    Object.assign(extraInfo.style, {
      display: "flex",
      flexWrap: "wrap",
      gap: "0.35rem",
      marginTop: "0.35rem"
    });

    const supportsHighlights = globalThis.CSS?.highlights && typeof Highlight === "function";
    for (const { key, label, pattern, color } of REVIEW_COUNTS) {
      const matches = [...text.matchAll(pattern)];
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn btn-sm";
      button.textContent = `${label} (${matches.length})`;
      button.setAttribute("aria-pressed", "false");
      button.disabled = !supportsHighlights || !matches.length;
      let ranges;
      button.addEventListener("click", () => {
        const active = button.getAttribute("aria-pressed") === "false";
        addReviewHighlightStyles();
        ranges ??= makeReviewHighlightRanges(matches, nodes);
        const name = `hotcrp-helper-${key}`;
        const highlight = CSS.highlights.get(name) ?? new Highlight();
        for (const range of ranges) {
          if (active) highlight.add(range);
          else highlight.delete(range);
        }
        if (highlight.size) CSS.highlights.set(name, highlight);
        else CSS.highlights.delete(name);

        button.setAttribute("aria-pressed", String(active));
        button.style.backgroundColor = active ? color : "";
        button.style.color = active ? "#1f2328" : "";
      });
      extraInfo.append(button);
    }

    const reviewHeader = header.closest(".revcard-head") ?? header.closest("h1, h2, h3, h4")
      ?? header.closest("a, button") ?? header;
    const divider = reviewHeader.querySelector(":scope > hr");
    (divider ?? reviewHeader).after(extraInfo);
  }

  const injectWordCount = (reviewCard, wordCount, textBlocks, enableExtraCounts) => {
      const header = reviewCard.querySelector(".revcard-header-name");
      if (!header || header.querySelector(".word-count-tag")) return;

      // Create word count span
      const span = document.createElement("span");
      span.className = "word-count-tag";
      span.textContent = ` (${wordCount} words)`;
      span.style.color = "blue";
      span.style.fontWeight = "normal";
      span.style.fontSize = "0.9em";
      header.appendChild(span);

      // --- Add extra counts ---
      if (enableExtraCounts) {
          injectReviewCounts(header, textBlocks);
      }
  };




  const injectScoreTableCount = (reviewId, wordCount) => {
    const scoreRows = document.querySelectorAll(".reinfotable .rl a[href^='#r']");
    scoreRows.forEach((a) => {
      if (a.textContent.includes(reviewId)) {
        if (a.parentElement.querySelector(".word-count-tag-red")) return;

        const span = document.createElement("span");
        span.className = "word-count-tag-red";
        span.textContent = ` (${wordCount} W)`;
        span.style.color = "red";
        span.style.fontWeight = "normal";
        span.style.fontSize = "0.9em";
        a.parentElement.appendChild(span);
      }
    });
  };


  const scanAllReviews = (enableExtraCounts = true) => {
    // const reviewCards = Array.from(document.querySelectorAll(".revcard[data-review-ordinal]")); // used for "previous" instances
    // const reviewCards = Array.from(document.querySelectorAll(".s-review[data-review-ordinal]")); // used by USENIX SEC26 B

    let reviewCards = Array.from(document.querySelectorAll(".revcard[data-review-ordinal]"));
    if (!reviewCards.length) {
      reviewCards = Array.from(document.querySelectorAll(".s-review[data-review-ordinal]"));
    }

    console.log("Scanning", reviewCards.length, "review cards");

    reviewCards.forEach((card) => {
      const rfSections = Array.from(
        card.querySelectorAll(".rf[data-rf], .rfd0[data-rf]")
      ).filter((el) => TARGET_DATA_RF.includes(el.getAttribute("data-rf")));

      const textBlocks = rfSections.map(section => section.querySelector(".revtext")).filter(Boolean);
      const fullText = textBlocks.map(block => block.innerText || block.textContent || "").join(" ");
      const wordCount = getWordCount(fullText);

      const reviewId = card.id.replace("r", "");
      // injectWordCount(card, wordCount);
      injectWordCount(card, wordCount, textBlocks, enableExtraCounts);
      injectScoreTableCount(reviewId, wordCount);
    });
  };

// ===== NEW COMMENT DEFAULTS =====

    const setNewCommentDefaults = ({defaultVisibility, defaultThread}) => {
      // HotCRP now separates the comment ID and field name with a colon.
      const fields = [
        ['select[id="cnew:visibility"], select#cnew-visibility', "visibilitySet", defaultVisibility || "admin"],
        ['select[id="cnew:thread"], select#cnew-thread', "threadSet", defaultThread || "rev"]
      ];
      for (const [selector, flag, value] of fields) {
        const select = document.querySelector(selector);
        if (!select || select.dataset[flag]) continue;
        if (!Array.from(select.options).some(option => option.value === value && !option.disabled)) continue;

        select.dataset[flag] = "true";
        select.value = value;
        select.setAttribute("data-default-value", value);
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
    };

  // ===== CONFIRM AUTHOR-VISIBLE COMMENTS =====

  const commentFormSelector = "form.s-comment-form";
  const authorCommentConfirmations = new WeakMap();

  function updateAuthorCommentConfirmation(form) {
    const authorVisible = form.elements.visibility?.value === "au";
    let confirmation = authorCommentConfirmations.get(form);
    if (!confirmation) {
      if (!authorVisible) return;
      const saveButton = form.elements.bsubmit;
      if (!saveButton) return;

      const row = document.createElement("div");
      row.className = "w-text hotcrp-helper-author-confirm";
      row.style.textAlign = "right";
      const label = document.createElement("label");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "ignore-diff";
      label.append(checkbox, " I confirm that I want authors to be able to read this comment");
      row.append(label);

      // Disabling the wrapper preserves HotCRP's own disabled state on Save.
      const fieldset = document.createElement("fieldset");
      fieldset.style.display = "contents";
      saveButton.before(fieldset);
      fieldset.append(saveButton);
      form.append(row);
      confirmation = { row, checkbox, fieldset };
      authorCommentConfirmations.set(form, confirmation);
      checkbox.addEventListener("change", () => updateAuthorCommentConfirmation(form));
    }

    if (!authorVisible) confirmation.checkbox.checked = false;
    confirmation.row.hidden = !authorVisible;
    confirmation.fieldset.disabled = authorVisible && !confirmation.checkbox.checked;
    return confirmation;
  }

  function updateOpenCommentEditors() {
    document.querySelectorAll(commentFormSelector).forEach(updateAuthorCommentConfirmation);
  }

  function blockUnconfirmedAuthorSubmission(event) {
    const form = event.target.closest(commentFormSelector);
    if (form?.elements.visibility?.value !== "au") return;
    const confirmation = updateAuthorCommentConfirmation(form);
    if (confirmation?.checkbox.checked) return;

    event.preventDefault();
    event.stopImmediatePropagation();
    confirmation?.checkbox.focus();
  }

  document.addEventListener("change", event => {
    const field = event.target;
    if (field.matches('select[name="visibility"]') && field.form?.matches(commentFormSelector)) {
      updateAuthorCommentConfirmation(field.form);
    }
  }, true);
  document.addEventListener("submit", blockUnconfirmedAuthorSubmission, true);
  document.addEventListener("click", event => {
    if (event.target.closest('[name="bsubmit"]')) blockUnconfirmedAuthorSubmission(event);
  }, true);
  // HotCRP can save directly from the textarea on Ctrl/Cmd+Enter.
  document.addEventListener("keydown", event => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey
        && event.target.matches('textarea[name="text"]')) {
      blockUnconfirmedAuthorSubmission(event);
    }
  }, true);


function normalizeReviewerEmails() {
  // Find the button that contains the current user's email
  const userButton = document.querySelector("#h-usermenubutton");
  if (!userButton) return;

  const rawText = userButton.textContent || "";
  const emailMatch = rawText.match(/[^\s<>"]+@[^\s<>"]+/);
  if (!emailMatch) return;

  const currentUserEmail = emailMatch[0].trim();
  if (!currentUserEmail) return;

  // Find reviewer entries in the summary table whose title is "This is you"
  const reviewerSpans = document.querySelectorAll(
    ".reinfotable .taghl[title]"
  );

  reviewerSpans.forEach((span) => {
    const title = (span.getAttribute("title") || "").trim().toLowerCase();
    if (title === "this is you") {
      span.setAttribute("title", currentUserEmail);
      // optional debug log
      console.log(
        'Normalized "This is you" to email:',
        currentUserEmail,
        "for span:",
        span
      );
    }
  });
}

const REVIEWER_MAIL_SETTINGS = ["mailRecipientSeparator", "showMailCopyButton"];

function applyReviewerMailSettings(actions, settings) {
  actions.dataset.recipientSeparator = settings.mailRecipientSeparator === ";" ? ";" : ",";
  actions.querySelector(".hotcrp-helper-mail-copy").hidden = settings.showMailCopyButton !== true;
}

function addReviewerMailButton() {
  const table = document.querySelector(".reinfotable table.reviewers");
  const summary = table?.closest(".reinfotable");
  if (!summary || summary.querySelector(".hotcrp-helper-mail-all")) return;

  // HotCRP uses rt2 through rt5 for PC, secondary, primary, and meta reviews.
  const reviewerCells = Array.from(table.querySelectorAll(":scope > tbody > tr.rl"),
    row => row.cells[1]).filter(cell => cell?.querySelector(".rto:is(.rt2, .rt3, .rt4, .rt5)"));
  if (!reviewerCells.length) return;

  const paperUrl = new URL(document.querySelector("#h-title a[href]")?.href || location.href);
  const paperPath = paperUrl.pathname.match(/\/paper(?:\.php)?(?:\/(\d+))?\/?$/);
  const paperId = paperPath?.[1] || paperUrl.searchParams.get("p");
  if (paperUrl.origin !== location.origin || !paperPath || !/^\d+$/.test(paperId || "")) return;

  // Share the submission link without account selection, view parameters, or a review fragment.
  paperUrl.pathname = paperUrl.pathname.replace(/\/u\/\d+(?=\/paper(?:[./]|$))/, "");
  paperUrl.search = "";
  paperUrl.hash = "";
  if (!paperPath[1]) paperUrl.searchParams.set("p", paperId);

  normalizeReviewerEmails();
  const reviewers = new Map();
  const metareviewers = new Map();
  let missingEmails = 0;
  for (const cell of reviewerCells) {
    const email = cell.querySelector(".taghl[title]")?.title.trim();
    if (/^[^\s@<>"(),;\\]+@[^\s@<>"(),;\\]+$/.test(email || "")) {
      const recipients = cell.querySelector(".rto.rt5") ? metareviewers : reviewers;
      const key = email.toLowerCase();
      if (!recipients.has(key)) recipients.set(key, email);
    } else {
      missingEmails++;
    }
  }

  const venue = document.querySelector("#h-site .header-site-name")?.textContent.trim()
    || document.title.match(/^#\d+\s+-\s+(.+)$/)?.[1].trim()
    || location.hostname;
  const placeholders = {
    "#paper": `#${paperId}`,
    "#paperID": paperId,
    "#conference": venue,
    "#venue": venue,
    "#link-to-paper": paperUrl.href,
    "#link": paperUrl.href
  };
  const fillTemplate = template => template.replace(/#[a-zA-Z][\w-]*/g,
    token => placeholders[token] ?? token);
  const subject = fillTemplate(reviewerMailTemplate.subject).replace(/[\r\n]+/g, " ");
  const body = fillTemplate(reviewerMailTemplate.body).replace(/\r\n|\r|\n/g, "\r\n");

  // An address with both roles belongs in CC only.
  for (const email of metareviewers.keys()) reviewers.delete(email);
  const encodeRecipients = recipients => Array.from(
    recipients.values(),
    email => encodeURIComponent(email).replace("%40", "@")
  );
  const to = encodeRecipients(reviewers);
  const cc = encodeRecipients(metareviewers);

  const mailto = separator => {
    const fields = [`subject=${encodeURIComponent(subject)}`];
    if (cc.length) fields.push(`cc=${cc.join(separator)}`);
    fields.push(`body=${encodeURIComponent(body)}`);
    return `mailto:${to.join(separator)}?${fields.join("&")}`;
  };

  const actions = document.createElement("div");
  actions.className = "hotcrp-helper-mail-all";
  actions.style.width = "min-content";
  actions.style.justifySelf = "end";

  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn btn-sm";
  button.textContent = "Send mail to all reviewers";
  button.disabled = true;
  button.addEventListener("click", () => {
    location.href = mailto(actions.dataset.recipientSeparator);
  });
  actions.append(button, makeEmailTextCopyControls(body));

  if (missingEmails) {
    const note = document.createElement("div");
    const assignment = missingEmails === 1 ? "assigned review has" : "assigned reviews have";
    note.className = "small";
    note.textContent = `${missingEmails} ${assignment} no visible email address.`;
    actions.appendChild(note);
  }
  Object.assign(table.parentElement.style, {
    display: "grid",
    gridTemplateColumns: "max-content"
  });
  table.after(actions);
  chrome.storage.local.get(REVIEWER_MAIL_SETTINGS, settings => {
    applyReviewerMailSettings(actions, settings);
    button.disabled = !to.length && !cc.length;
  });
}

function makeEmailTextCopyControls(body) {
  const controls = document.createElement("div");
  controls.className = "hotcrp-helper-mail-copy";
  controls.hidden = true;
  controls.style.marginTop = "0.35em";

  const copyButton = document.createElement("button");
  copyButton.type = "button";
  copyButton.className = "btn btn-sm";
  copyButton.textContent = "Copy email text";
  copyButton.disabled = !body.trim();

  const status = document.createElement("div");
  status.setAttribute("role", "status");

  const bodyField = document.createElement("textarea");
  bodyField.value = body;
  bodyField.readOnly = true;
  bodyField.hidden = true;
  bodyField.rows = 4;
  bodyField.style.width = "100%";
  bodyField.setAttribute("aria-label", "Mail body");

  copyButton.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(body);
      bodyField.hidden = true;
      status.textContent = "Email text copied";
    } catch {
      status.textContent = "Copy the selected text";
      bodyField.hidden = false;
      bodyField.focus();
      bodyField.select();
    }
  });

  controls.append(copyButton, status, bodyField);
  return controls;
}


// ===== REBUTTAL NORMALIZED WORD COUNT =====

/* This function:
- First, finds if there  is a "rebuttal" in the hotcrp page
- If there is, it reads its HTML-formatted text, and re-calculates the wordcount by applying a new heuristic
---> A space is added AFTER certain characters and BEFORE other characters
------> This makes it so that using punctuation to bypass the wordcount does not work (e.g., writing "today_is_a_good_day" counts as 1 word for HotCRP, but as 5 words for my extension because the text becomes "today_ is_ a_ good_ day"
- There is no change done to the rebuttal: the new wordcount is computed and visualized on HotCRP next to the wordcount automatically provided by HotCRP
 */


function addNormalizedWordCount() {
  // I took the names from USENIX Security26, but also from SaTML26, AsiaCCS26, EuroSP26
  document.querySelectorAll(
    "article#response, article#Mainresponse, article#Authorresponse, article#Rebuttalresponse"
  ).forEach(rebuttal => {

    // avoid duplicates
    if (rebuttal.dataset.wordcountDone) return;

    const textContainer = rebuttal.querySelector(".cmttext");
    const header = rebuttal.querySelector("header");

    if (!textContainer || !header) return;

    let text = textContainer.innerText; // NOTE that "innerText" takes the rendered HTML (which may differ from, e.g., the markdown)

    // ===== 0. Extract URLs (they should count as one word and omitted from the count) =====
    const urlRegex = /(https?:\/\/[^\s]+|www\.[^\s]+)/g;
    const urls = [];

    let protectedText = text.replace(urlRegex, (match) => {
      urls.push(match);
      return `__URL_${urls.length - 1}__`;
    });

    const charsAfter = ["-", "_", ")", ",", ".", ";", "?", "!", ":", "—", "]", "}"];
    const charsBefore = ["(", "[", "{"];
    const allPunct = "-_.,;:()[]{}!?\"'`~@#$%^&*+=<>/\\|";

    let normalizedText = protectedText;


    // ===== 1. Add space AFTER the characters in "charsAfter" =====
    charsAfter.forEach(ch => {
      const escaped = ch.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');

      const punctEscaped = allPunct.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');

      const regex = new RegExp(
        `${escaped}(?![\\s${punctEscaped}])`,
        "g"
      );



      normalizedText = normalizedText.replace(regex, ch + " ");
    });

    // ===== 2. Add space BEFORE the characters in "charsBefore" =====
    charsBefore.forEach(ch => {
      const escaped = ch.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');

      const regex = new RegExp(
        `(?<![\\s${charsBefore.map(c => c.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&')).join("")}])${escaped}`,
        "g"
      );

      normalizedText = normalizedText.replace(regex, " " + ch);
    });

    // ===== 3. Fix decimal numbers (e.g., 23.12 should not be split) =====
    normalizedText = normalizedText.replace(/(\d+)\.\s+(\d+)/g, "$1.$2");

    // ===== 4. Clean spaces to prepare the counting =====
    normalizedText = normalizedText.replace(/\s+/g, " ").trim();
    const wordCount = normalizedText.split(" ").length;

    // ===== 5. Show new wordcount =====

    const div = document.createElement("div");
    div.className = "cmtwords words need-tooltip";
    div.setAttribute("title",
      "Normalized word count: computed after virtually adding spaces after punctuation to prevent undercounting tricks."
    );
    div.setAttribute("aria-label",
      "Normalized word count after splitting tokens on punctuation."
    );
    div.style.fontWeight = "bold";
    div.style.marginLeft = "8px";
    div.textContent = `· Normalized wordcount: ${wordCount} words`;

    const existing = header.querySelector(".cmtwords");
    if (existing) {
      existing.insertAdjacentElement("afterend", div);
    } else {
      header.appendChild(div);
    }

    rebuttal.dataset.wordcountDone = "true"; // flag to avoid duplicates
  });
}




// ===== REVIEWER LAST ACTIVITY =====

function cleanName(raw) {
    if (!raw) return "";

    // Convert HTML → plain text
    const tmp = document.createElement("div");
    tmp.innerHTML = raw;
    return tmp.textContent.trim();
}

function getReviewerLastActivity() {
    const activity = {};

    document.querySelectorAll("script").forEach(s => {
        const text = s.textContent;

        // Reviews
        const reviewMatches = text.matchAll(/hotcrp\.add_review\((\{.*?\})\);/gs);
        for (const match of reviewMatches) {
            try {
                const obj = JSON.parse(match[1]);
                const name = cleanName(obj.reviewer);
                const ts = obj.modified_at;

                if (!activity[name] || activity[name] < ts) {
                    activity[name] = ts;
                }
            } catch (e) {}
        }

        // Comments
        const commentMatches = text.matchAll(/hotcrp\.add_comment\((\{.*?\})\);/gs);
        for (const match of commentMatches) {
            try {
                const obj = JSON.parse(match[1]);
                const name = cleanName(obj.author);
                const ts = obj.modified_at;

                if (!activity[name] || activity[name] < ts) {
                    activity[name] = ts;
                }
            } catch (e) {}
        }
    });

    return activity;
}


function daysSince(ts) {
    const now = Date.now() / 1000; // seconds
    return Math.floor((now - ts) / 86400);
}


// ===== REVIEWER COMMENT COUNTS AFTER REBUTTAL =====

function enhanceReviewerSummaryWithPostRebuttalComments() {
  // First, normalize any "This is you" titles to the actual email
  normalizeReviewerEmails();

  // Find the reviewer summary table
  const container = document.querySelector(".reinfotable-container .reinfotable table.reviewers");
  if (!container) return;

  const table = container;
  const headerRow = table.querySelector("thead tr");
  if (!headerRow) return;

  // Avoid adding columns multiple times
  if (headerRow.querySelector(".comreb-header")) {
    return;
  }

  // --- 1. Detect rebuttal (response) article ---
  const rebuttalArticle = document.querySelector("article.response[id*='response']");
  const hasRebuttal = !!rebuttalArticle;

  // --- 2. Build email -> #comments-after-rebuttal map ---
  const commentCountsByEmail = {};

  if (hasRebuttal) {
    const commentArticles = Array.from(
      document.querySelectorAll("article.comment[id^='c']")
    );

    commentArticles.forEach((comment) => {
      // Only count comments that are AFTER the rebuttal in document order
      const isAfterRebuttal =
        rebuttalArticle.compareDocumentPosition(comment) &
        Node.DOCUMENT_POSITION_FOLLOWING;

      if (!isAfterRebuttal) return;

      const authorNode = comment.querySelector(".cmtname[title]");
      if (!authorNode) return;

      const email = authorNode.getAttribute("title");
      if (!email) return;

      commentCountsByEmail[email] = (commentCountsByEmail[email] || 0) + 1;
    });
  }

  // --- 3. Add header columns: "ComReb #", "Email", "LastActivity" ---
  const comRebTh = document.createElement("th");
  comRebTh.className = "rlscore comreb-header";
  comRebTh.textContent = "ComReb #";
  comRebTh.setAttribute("aria-label",
      "Comments posted after submission of the author's rebuttal."
    );

  const emailTh = document.createElement("th");
  emailTh.className = "rlscore email-header";
  emailTh.textContent = "Email";
  emailTh.setAttribute("aria-label",
      "Inferred from the tooltip of the reviewer's name."
    );

  const lastActivityTh = document.createElement("th");
  lastActivityTh.className = "rlscore lastactivity-header";
  lastActivityTh.textContent = "LastActivity";
  lastActivityTh.setAttribute("aria-label",
      "Days passed since submitting/updating the review, or posting a comment (for this specific paper)."
    );

  headerRow.appendChild(comRebTh);
  headerRow.appendChild(emailTh);
  headerRow.appendChild(lastActivityTh);

  // --- 4. Fill rows with per-reviewer counts and email icons and last activity ---
  const rows = table.querySelectorAll("tbody tr.rl");

  const activity = getReviewerLastActivity();

  rows.forEach((row) => {
    const reviewerSpan = row.querySelector("span.taghl[title]");
    const email = reviewerSpan ? reviewerSpan.getAttribute("title") : null;

    // ComReb # cell
    const comRebTd = document.createElement("td");
    comRebTd.className = "rlscore comreb-cell";

    if (!hasRebuttal) {
      // No response => N/A for everyone
      comRebTd.textContent = "N/A";
    } else if (email && commentCountsByEmail[email] != null) {
      // Reviewer has comments after rebuttal
      comRebTd.textContent = commentCountsByEmail[email];
    } else if (email) {
      // Reviewer has zero comments after rebuttal
      comRebTd.textContent = "0";
    } else {
      // No email associated (e.g., special row)
      comRebTd.textContent = "—";
    }

    // Email cell with ✉
    const emailTd = document.createElement("td");
    emailTd.className = "rlscore email-cell";

    if (email) {
      const link = document.createElement("a");
      link.href = `mailto:${email}`;
      link.textContent = "✉";
      link.title = email;
      link.style.textDecoration = "none";
      emailTd.appendChild(link);
    } else {
      emailTd.textContent = "—";
    }

    row.appendChild(comRebTd);
    row.appendChild(emailTd);

    const nameEl = row.querySelector(".taghl");
    if (nameEl) {
      const name = cleanName(nameEl.textContent);

      const td = document.createElement("td");

      if (activity[name]) {
        const d = daysSince(activity[name]);
        td.textContent = d === 0 ? "today" : d + " days ago";
      } else {
        td.textContent = "-";
      }
      row.appendChild(td);
    }
  });
}



    const loadSettings = () => {
      chrome.storage.sync.get(
        ["showWordCount", "showDecisionRecommendationR1", "showExtraCounts", "showCommentStats", "showNormalizedWordCount", "defaultVisibility", "defaultThread"],
        (result) => {
          setNewCommentDefaults(result);

          const enableWordCount = result.showWordCount ?? true;
          const enableDecisionRecommendationR1 = result.showDecisionRecommendationR1 ?? true;
          const enableExtraCounts = result.showExtraCounts ?? true;
          const enableCommentStats = result.showCommentStats ?? true;
          const enableNormalizedWordCount = result.showNormalizedWordCount ?? true;



          if (enableDecisionRecommendationR1) {
              checkPriobidAndMetrics();
          }
          if (enableWordCount && !wordCountInitialized) {
              scanAllReviews(enableExtraCounts);
              wordCountInitialized = true;
          }
          if (enableCommentStats) {
              computeAndDisplayCommentStats();
          }

          if (!reviewerSummaryCommentsInitialized) {
              enhanceReviewerSummaryWithPostRebuttalComments();
              reviewerSummaryCommentsInitialized = true;
          }

          addReviewerMailButton();

          if (enableNormalizedWordCount) {
              addNormalizedWordCount();
          }

        }
      );
    };


  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !REVIEWER_MAIL_SETTINGS.some(key => Object.hasOwn(changes, key))) return;
    const actions = document.querySelector(".hotcrp-helper-mail-all");
    if (actions) {
      chrome.storage.local.get(REVIEWER_MAIL_SETTINGS, settings => {
        applyReviewerMailSettings(actions, settings);
      });
    }
  });

  const observer = new MutationObserver(() => {
    updateOpenCommentEditors();
    loadSettings();
  });

  observer.observe(document.body, { childList: true, subtree: true });
  updateOpenCommentEditors();

  // Fallback interval
  setTimeout(loadSettings, 1500);
})();

// ===== CHECK FOR #priobid AND EXTRACT METRICS =====




function checkPriobidAndMetrics() {

  if (alreadyCheckedPriobid) return;  // Prevent re-running
  alreadyCheckedPriobid = true;

  let priobid = false;
  const Merits = [];
  const Expertises = [];
  const OpenScienceValues = [];

  // 1. Check if #priobid is present inside the #foldtags div
  const foldtagsDiv = document.getElementById("foldtags");
  if (foldtagsDiv && foldtagsDiv.innerHTML.includes("#priobid")) {
    priobid = true;
  }

  // 2. Read merit and expertise scores, or confidence on forms such as SaTML.
  const reinfotable = document.querySelector(".reinfotable-container");
  if (reinfotable) {
    const rows = reinfotable.querySelectorAll("tr.rl");
    const expertiseSelector = reinfotable.querySelector('[data-rf="RevExp"]')
      ? '[data-rf="RevExp"]'
      : '[data-rf="RevCon"]';

    rows.forEach(row => {
      const meritCell = row.querySelector('[data-rf="OveMer"]');
      const expertCell = row.querySelector(expertiseSelector);
      const openSciCell = row.querySelector('[data-rf="OpeSciMat"]');

      const merit = Number.parseInt(meritCell?.textContent, 10);
      const expertise = Number.parseInt(expertCell?.textContent, 10);
      const openSci = openSciCell?.innerText?.trim();

      if (Number.isInteger(merit) && Number.isInteger(expertise)) {
        Merits.push(merit);
        Expertises.push(expertise);
      }
      if (openSci) OpenScienceValues.push(openSci);

    });
  }

  // 3. Console output
  console.log("priobid:", priobid);
  console.log("Merits:", Merits);
  console.log("Expertises:", Expertises);

  // 4. Inject CHECKED above the "Submitted" <p>
  const submittedPara = document.querySelector("p.pgsm");
  // if (submittedPara) {
  //   const checkNote = document.createElement("p");
  //   checkNote.textContent = "CHECKED";
  //   checkNote.style.color = "green";
  //   checkNote.style.fontWeight = "bold";
  //   submittedPara.parentNode.insertBefore(checkNote, submittedPara);
  // }
  const hasOpenScienceIssue = OpenScienceValues.some(v => v !== "1");
  if (hasOpenScienceIssue) {
    const warning = document.createElement("p");
    warning.textContent = "There is an OpenScience Issue! (please double check the repository and verify if the reviewers are correct or not)";
    warning.style.color = "orange";
    warning.style.fontWeight = "bold";
    warning.style.marginTop = "-8px";
    submittedPara.parentNode.insertBefore(warning, submittedPara);
  }

  const decision = evaluateReviews(priobid, Merits, Expertises);
  console.log("Decision:", decision);

    // Add it below the CHECKED label
  if (submittedPara) {
    const decisionNote = document.createElement("p");
    decisionNote.textContent = "AUTOMATED CHECK: " + decision;
    decisionNote.style.fontStyle = "italic";
    decisionNote.style.color = "green";
    decisionNote.style.marginTop = "-10px";
    submittedPara.parentNode.insertBefore(decisionNote, submittedPara);
  }


}

// ===== Evaluate reviews based on metrics =====

function evaluateReviews(priobid, numericMerits, numericExpertises) {
  const meritSum = numericMerits.reduce((a, b) => a + b, 0);

  // Case 1: Not enough reviews
  if (numericMerits.length < 2 || numericExpertises.length < 2) {
    return "Advance to R2 (not enough reviews with both scores)";
  }

  // Case 2: Low support, all expertise < 2
  if (meritSum <= 3 && numericExpertises.every(e => e < 2)) {
    return "Advance to R2 (low expertise)";
  }

  // Case 3: Low support, at least one expertise >= 3
  if (meritSum <= 3 && numericExpertises.some(e => e >= 3)) {
    return "Suggest Reject (poor support, high expertise)";
  }

  // Case 4: Low support, no high expertise, priobid true
  if (meritSum <= 3 && numericExpertises.every(e => e < 3) && priobid) {
    return "Suggest Likely Reject (priobid, poor support)";
  }

  // Case 5: Low support, no high expertise, priobid false
  if (meritSum <= 3 && numericExpertises.every(e => e < 3) && !priobid) {
    return "Advance to R2 (poor support, but low expertise)";
  }

  // Case 6: All merits == 2, total merit > 3
  if (meritSum > 3 && numericMerits.every(m => m === 2)) {
    if (numericExpertises.every(e => e >= 3) || (numericExpertises.every(e => e >= 2) && priobid)) {
      return "Suggest Likely Reject (scarce support, high-confidence, or priobid)";
    } else {
      return "Suggest Advance to R2 (scarce support, but not enough expertise)";
    }
  }

  // Case 7: Sum merits > 3
  if (meritSum > 3) {
    return "Suggest Advance to R2 (good support, but double-check or discuss with reviewers to confirm)";
  }

  // Fallback
  return "No clear recommendation";
}

// ===== COMMENT STATS (count comments, words, characters) =====

function computeAndDisplayCommentStats() {

    // prevent repeated execution
  if (commentStatsInjected) return;

  // 1. Collect comments
  const comments = document.querySelectorAll(".cmtrevvis, .cmtpcvis");
  const numComments = comments.length;

  let totalWords = 0;
  let totalChars = 0;

  comments.forEach((cmt) => {
    // Text is in .cmttext (HTML) or sometimes .cmtmsg/.fx20 depending on HotCRP variant
    const textContainer =
      cmt.querySelector(".cmttext") ||
      cmt.querySelector(".cmtmsg") ||
      cmt.querySelector(".cmtmsg.fx20");

    if (!textContainer) return;

    const text = textContainer.innerText || textContainer.textContent || "";
    const words = text.trim().split(/\s+/).filter(Boolean);

    totalWords += words.length;
    totalChars += text.length;
  });

  // 2. Find the "Reviews and comments in plain text" <p> anchor
  const plainTextLink = document.querySelector(
    "p.sd.mt-5 a[href*='text=1']"
  );
  const anchorP = plainTextLink ? plainTextLink.closest("p.sd.mt-5") : null;

  if (!anchorP) {
    console.log("HotCRP helper: plain-text reviews link not found, skipping comment stats injection.");
    return;
  }

  // 3. Create or reuse a stats <p> directly *after* that anchor
  let statsP = document.getElementById("hotcrp-comment-stats");
  if (!statsP) {
    statsP = document.createElement("p");
    statsP.id = "hotcrp-comment-stats";
    statsP.style.marginTop = "0.5em";
    statsP.style.fontSize = "0.9em";
    statsP.style.color = "#444";
    // Insert after the <p class="sd mt-5">...</p>
    anchorP.insertAdjacentElement("afterend", statsP);
  }

  statsP.textContent =
    `Comments: ${numComments} · Total length: ` +
    `${totalWords} words / ${totalChars} characters`;

  // mark as done so we don't keep recomputing
  commentStatsInjected = true;
}
