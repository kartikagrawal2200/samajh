"use strict";

/* ==========================================================================
   Samajh: frontend logic (plain JS, no frameworks)
   ========================================================================== */

/* ---------- Config ---------- */
const API_BASE = "https://samajh-k.onrender.com";
const USE_MOCK = false;                    // true = hardcoded sample data, no backend needed
const MAX_FILE_MB = 10;
const REQUEST_TIMEOUT_MS = 90000;
const MOCK_DELAY_MS = 2600;

/* ---------- Constants ---------- */
const LANGUAGES = {
  hinglish: "Hinglish",
  hindi: "Hindi",
  english: "English",
  spanish: "Spanish",
  german: "German",
  french: "French",
  japanese: "Japanese",
};
const SEVERITY_LABEL = { high: "High risk", medium: "Medium risk", low: "Low risk" };
const SEVERITY_ORDER = { high: 0, medium: 1, low: 2 };
const SVG_NS = "http://www.w3.org/2000/svg";

const CHAT_PLACEHOLDER = {
  hinglish: "Jaise: Deposit wapas kab milega?",
  hindi: "जैसे: डिपॉज़िट वापस कब मिलेगा?",
  english: "For example: When do I get my deposit back?",
  spanish: "Por ejemplo: ¿Cuándo me devuelven el depósito?",
  german: "Zum Beispiel: Wann bekomme ich meine Kaution zurück?",
  french: "Par exemple : Quand vais-je récupérer mon dépôt ?",
  japanese: "例：敷金はいつ返金されますか？",
};

const CHAT_SUGGESTIONS = {
  hinglish: ["Sabse pehle mujhe kya karna chahiye?", "Kya isme kuch mere against hai?", "Deadline miss ho gayi to kya hoga?"],
  hindi: ["मुझे सबसे पहले क्या करना चाहिए?", "क्या इसमें कुछ मेरे खिलाफ़ है?", "डेडलाइन छूट गई तो क्या होगा?"],
  english: ["What should I do first?", "Is anything here unfair to me?", "What happens if I miss a deadline?"],
  spanish: ["¿Qué debo hacer primero?", "¿Hay algo injusto para mí aquí?", "¿Qué pasa si incumplo un plazo?"],
  german: ["Was sollte ich zuerst tun?", "Ist hier etwas unfair für mich?", "Was passiert, wenn ich eine Frist verpasse?"],
  french: ["Que dois-je faire en premier ?", "Y a-t-il quelque chose d'injuste ici ?", "Que se passe-t-il si je manque une échéance ?"],
  japanese: ["最初に何をすればいいですか？", "自分に不利な条件はありますか？", "期限を過ぎるとどうなりますか？"],
};

/* ---------- Sample data (used when USE_MOCK is true, and for "See a sample result") ---------- */
const MOCK_ANALYSIS = {
  doc_type: "rent agreement",
  summary:
    "Ye 11 mahine ka rent agreement hai. Aap har mahine ₹18,000 rent denge aur shuru mein ₹54,000 security deposit jama karenge.\n\n" +
    "Rent har mahine ki 10 tareekh tak dena hai, warna ₹200 roz ka late fee lagega. Har saal rent 10% badh jayega, aur ghar chhodne se pehle 2 mahine ka likhit notice dena hoga.\n\n" +
    "Deposit wapas milne ki shart thodi dhundhli hai, isliye sign karne se pehle us clause ko clear karwa lena sabse zaroori hai.",
  amounts: [
    { label: "Monthly rent", value: "₹18,000" },
    { label: "Security deposit", value: "₹54,000" },
    { label: "Maintenance (per month)", value: "₹1,500" },
    { label: "Late fee", value: "₹200 per day" },
    { label: "Yearly rent increase", value: "10%" },
  ],
  deadlines: [
    {
      title: "Is mahine ka rent do",
      date: "2026-12-10",
      action: "₹18,000 landlord ke account mein 10 tareekh tak bhej dein, warna ₹200 roz ka late fee lagega.",
    },
    {
      title: "Agreement register karwao",
      date: "2026-12-20",
      action: "Dono parties ko sub-registrar office jaakar agreement register karwana hai. Original copy apne paas rakhein.",
    },
    {
      title: "Ghar chhodne ka notice do",
      date: "2027-04-30",
      action: "Agar aap agreement khatam hone par ghar chhodna chahte hain, to is tareekh tak likhit notice de dein.",
    },
  ],
  risks: [
    {
      clause: "The security deposit shall be refunded within 90 days of vacating, after deducting such amounts as the Landlord deems necessary.",
      why_risky:
        "Landlord apni marzi se paisa kaat sakta hai aur deposit 90 din tak rok sakta hai. Kitna aur kis kaaran se kat sakta hai, ye likha nahi hai.",
      severity: "high",
    },
    {
      clause: "The monthly rent shall increase by 10% on each anniversary of this Agreement without further notice.",
      why_risky:
        "Har saal 10% badhna kaafi zyada hai aur bina notice ke badhega, to budget bigad sakta hai. Increase kam ya negotiable rakhne ki koshish karein.",
      severity: "medium",
    },
    {
      clause: "The Tenant shall give two months' written notice before vacating the premises.",
      why_risky: "Notice period lamba hai. Agar aap jaldi ghar chhodte hain to 2 mahine ka rent dena pad sakta hai.",
      severity: "low",
    },
  ],
  sources: [
    { title: "India Code: central Acts and legislation", url: "https://www.indiacode.nic.in/" },
    { title: "Ministry of Housing and Urban Affairs", url: "https://mohua.gov.in/" },
  ],
};

/* ---------- App state ---------- */
const state = {
  file: null,
  previewUrl: null,
  analysis: null,
  chat: [],          // [{ role: "user" | "assistant", content: "..." }], kept in memory only
  busy: false,
  chatBusy: false,
  statusTimer: null,
  wakeTimer: null,
  emailToken: 0,
};

/* ==========================================================================
   Small helpers
   ========================================================================== */
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Create an element safely (text is always set as text, never as HTML). */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) if (child != null) node.append(child);
  return node;
}

function icon(name) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "ic");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(SVG_NS, "use");
  use.setAttribute("href", "#i-" + name);
  svg.append(use);
  return svg;
}

const clone = (value) => JSON.parse(JSON.stringify(value));
const text = (value) => (value == null ? "" : String(value));
const sentenceCase = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const slug = (s) => text(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

function fmtSize(bytes) {
  return bytes < 1024 * 1024 ? Math.max(1, Math.round(bytes / 1024)) + " KB" : (bytes / 1024 / 1024).toFixed(1) + " MB";
}

function parseDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(text(value));
  if (!m) return null;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return date.getMonth() === Number(m[2]) - 1 ? date : null;
}

function daysFromToday(date) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((date - today) / 86400000);
}

function relativeLabel(diff) {
  if (diff < 0) return `${-diff} ${-diff === 1 ? "day" : "days"} overdue`;
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff <= 60) return `In ${diff} days`;
  return `In ${Math.round(diff / 30)} months`;
}

function languageValue() {
  return $("language").value;
}

/* ---------- Tiny, safe formatter for **bold** and "- bullet" lines ---------- */
function inlineFormat(str) {
  const frag = document.createDocumentFragment();
  str.split(/(\*\*[^*]+\*\*)/g).forEach((part) => {
    if (/^\*\*[^*]+\*\*$/.test(part)) frag.append(el("strong", { text: part.slice(2, -2) }));
    else if (part) frag.append(part);
  });
  return frag;
}

function renderRich(container, value) {
  container.replaceChildren();
  let list = null;
  text(value).split(/\r?\n/).forEach((raw) => {
    const line = raw.trim();
    if (!line) { list = null; return; }
    const bullet = /^[-*\u2022]\s+(.*)/.exec(line);
    if (bullet) {
      if (!list) { list = el("ul"); container.append(list); }
      list.append(el("li", {}, inlineFormat(bullet[1])));
    } else {
      list = null;
      container.append(el("p", {}, inlineFormat(line)));
    }
  });
}

/* ==========================================================================
   Toast
   ========================================================================== */
let toastTimer = null;

function toast(message, type = "error") {
  const node = $("toast");
  node.className = "toast toast--" + type;
  $("toastMsg").textContent = message;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, type === "error" ? 7000 : 4000);
}

function hideToast() {
  $("toast").hidden = true;
}

/* ==========================================================================
   API layer (real backend, or mock when USE_MOCK is true)
   ========================================================================== */
async function readError(res) {
  try {
    const data = await res.json();
    if (typeof data.detail === "string") return data.detail;
    if (Array.isArray(data.detail) && data.detail[0] && data.detail[0].msg) return data.detail[0].msg;
  } catch (_) { /* response was not JSON */ }
  return `Something went wrong on the server (error ${res.status}). Please try again.`;
}

async function apiFetch(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(API_BASE + path, { ...options, signal: controller.signal });
    if (!res.ok) throw new Error(await readError(res));
    return res;
  } catch (err) {
    if (err.name === "AbortError") throw new Error("That took too long. Please try again.");
    if (err instanceof TypeError) throw new Error(`Can't reach the Samajh server at ${API_BASE}. Check that the backend is running.`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

const postJson = (path, body) =>
  apiFetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** POST /api/analyze (multipart: file, language) */
async function analyzeDocument(file, language) {
  if (USE_MOCK) {
    await sleep(MOCK_DELAY_MS);
    return clone(MOCK_ANALYSIS);
  }
  const form = new FormData();
  form.append("file", file);
  form.append("language", language);
  const res = await apiFetch("/api/analyze", { method: "POST", body: form });
  return res.json();
}

/** POST /api/calendar {title, date, notes} -> .ics Blob */
async function requestCalendar(payload) {
  if (USE_MOCK) {
    await sleep(500);
    return new Blob([buildIcs(payload)], { type: "text/calendar" });
  }
  const res = await postJson("/api/calendar", payload);
  return res.blob();
}

/** POST /api/draft-email {analysis, goal, language} -> {subject, body} */
async function requestDraftEmail(payload) {
  if (USE_MOCK) {
    await sleep(1200);
    return mockEmail(payload);
  }
  const data = await (await postJson("/api/draft-email", payload)).json();
  return { subject: text(data.subject), body: text(data.body) };
}

/** POST /api/chat {analysis, history, question, language} -> {reply} */
async function requestChat(payload) {
  if (USE_MOCK) {
    await sleep(1100);
    return mockReply(payload.language);
  }
  const data = await (await postJson("/api/chat", payload)).json();
  return text(data.reply);
}

/* ---------- Mock helpers ---------- */
function buildIcs({ title, date, notes }) {
  const start = parseDate(date) || new Date();
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
  const ymd = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const esc = (s) => text(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Samajh//Mock//EN",
    "BEGIN:VEVENT",
    `UID:${Date.now()}-${Math.random().toString(36).slice(2)}@samajh.local`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${ymd(start)}`,
    `DTEND;VALUE=DATE:${ymd(end)}`,
    `SUMMARY:${esc(title)}`,
    `DESCRIPTION:${esc(notes)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
}

function mockEmail({ goal, language }) {
  const match = /clause: "([\s\S]*?)"\. Why/.exec(goal);
  const clause = match ? match[1] : "this clause";
  const emails = {
    english: {
      subject: "Request to clarify a clause in our rent agreement",
      body: `Hello,\n\nI'd like to discuss one clause in our rent agreement:\n\n"${clause}"\n\nAs written, this clause is unclear and could be unfair to me. Could we change it or spell it out in writing before I sign?\n\nThank you,\n[Your name]`,
    },
    hinglish: {
      subject: "Rent agreement ki ek clause par clarification",
      body: `Namaste,\n\nMain hamare rent agreement ki ek clause ke baare mein baat karna chahta/chahti hoon:\n\n"${clause}"\n\nMeri chinta ye hai ki ye clause clear nahi hai aur mere liye risky ho sakta hai. Kya hum ise sign karne se pehle likhit mein clear kar sakte hain?\n\nDhanyavaad,\n[Aapka naam]`,
    },
    hindi: {
      subject: "रेंट एग्रीमेंट की एक शर्त पर स्पष्टीकरण",
      body: `नमस्ते,\n\nमैं हमारे रेंट एग्रीमेंट की एक शर्त के बारे में बात करना चाहता/चाहती हूँ:\n\n"${clause}"\n\nमेरी चिंता यह है कि यह शर्त साफ़ नहीं है और मेरे लिए जोखिम भरी हो सकती है। क्या हम साइन करने से पहले इसे लिखित में स्पष्ट कर सकते हैं?\n\nधन्यवाद,\n[आपका नाम]`,
    },
    spanish: {
      subject: "Solicitud para aclarar una cláusula del contrato",
      body: `Hola,\n\nMe gustaría comentar una cláusula del contrato:\n\n"${clause}"\n\nTal como está redactada, no queda clara y podría perjudicarme. ¿Podríamos modificarla o aclararla por escrito antes de firmar?\n\nGracias,\n[Tu nombre]`,
    },
    german: {
      subject: "Bitte um Klärung einer Vertragsklausel",
      body: `Hallo,\n\nich möchte gerne eine Klausel in unserem Vertrag besprechen:\n\n"${clause}"\n\nSo wie sie formuliert ist, ist sie unklar und könnte für mich nachteilig sein. Könnten wir sie vor der Unterschrift schriftlich klarstellen oder anpassen?\n\nVielen Dank,\n[Ihr Name]`,
    },
    french: {
      subject: "Demande de clarification sur une clause du contrat",
      body: `Bonjour,\n\nJe souhaiterais discuter d'une clause du contrat :\n\n"${clause}"\n\nTelle qu'elle est rédigée, elle manque de clarté et pourrait être risquée pour moi. Pourrions-nous la modifier ou la préciser par écrit avant la signature ?\n\nMerci,\n[Votre nom]`,
    },
    japanese: {
      subject: "契約書の条項についての確認のお願い",
      body: `お世話になっております。\n\n契約書内の以下の条項についてご相談があります。\n\n「${clause}」\n\n現在の表現では内容が曖昧で、当方に不利になる可能性があります。署名前に書面で明確化または修正することは可能でしょうか。\n\nよろしくお願いいたします。\n[お名前]`,
    },
  };
  return emails[language] || emails.english;
}

function mockReply(language) {
  const replies = {
    english:
      "Start with the deposit clause. Before you sign:\n- Ask the landlord to write down what can be deducted and a maximum amount.\n- Get a signed receipt for the **₹54,000** deposit.\n- Take dated photos of the flat so damage claims can be checked later.",
    hinglish:
      "Sabse pehle deposit wali clause dekhiye. Sign karne se pehle:\n- Landlord se likhwayein ki kya-kya kaata ja sakta hai aur zyada se zyada kitna.\n- **₹54,000** deposit ki signed receipt le lijiye.\n- Ghar ki date wali photos kheench lijiye, taaki baad mein damage ka jhagda na ho.",
    hindi:
      "सबसे पहले डिपॉज़िट वाली शर्त देखिए। साइन करने से पहले:\n- मकान मालिक से लिखवाइए कि क्या-क्या काटा जा सकता है और अधिकतम कितना।\n- **₹54,000** डिपॉज़िट की साइन की हुई रसीद लीजिए।\n- घर की तारीख़ वाली फ़ोटो खींच लीजिए, ताकि बाद में नुकसान को लेकर विवाद न हो।",
    spanish:
      "Empieza por la cláusula del depósito. Antes de firmar:\n- Pide que se especifique por escrito qué se puede descontar y el límite máximo.\n- Consigue un recibo firmado del depósito de **₹54,000**.\n- Toma fotos con fecha del lugar para evitar disputas futuras.",
    german:
      "Beginnen Sie mit der Kautionsklausel. Vor der Unterschrift:\n- Lassen Sie schriftlich festhalten, was abgezogen werden darf und bis zu welchem Höchstbetrag.\n- Holen Sie eine unterschriebene Quittung über die Kaution von **₹54,000** ein.\n- Machen Sie datierte Fotos der Wohnung.",
    french:
      "Commencez par la clause du dépôt de garantie. Avant de signer :\n- Demandez à préciser par écrit ce qui peut être déduit et le montant maximum.\n- Obtenez un reçu signé pour le dépôt de **₹54,000**.\n- Prenez des photos datées du logement.",
    japanese:
      "まずは敷金の条項から確認しましょう。署名前に：\n- 差し引かれる項目と上限額を書面で明記してもらってください。\n- **₹54,000** の預かり証（署名入り）を受け取ってください。\n- 退去時のトラブルを防ぐため、日付入りで部屋の写真も撮っておきましょう。",
  };
  return replies[language] || replies.english;
}

/* ==========================================================================
   File selection
   ========================================================================== */
function isSupported(file) {
  return file.type.startsWith("image/") || file.type === "application/pdf" || /\.(pdf|jpe?g|png|webp|heic|heif)$/i.test(file.name);
}

function setFile(file) {
  if (!file) return;
  if (!isSupported(file)) {
    toast("That file type isn't supported. Add a photo or a PDF.");
    return;
  }
  if (file.size > MAX_FILE_MB * 1024 * 1024) {
    toast(`That file is ${fmtSize(file.size)}. Please use one under ${MAX_FILE_MB} MB.`);
    return;
  }
  clearFile();
  state.file = file;
  renderFile();
}

function clearFile() {
  if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
  state.previewUrl = null;
  state.file = null;
  renderFile();
}

function renderFile() {
  const file = state.file;
  $("sheetIdle").hidden = !!file;
  $("sheetFile").hidden = !file;
  $("analyzeBtn").disabled = !file || state.busy;
  if (!file) return;

  const isImage = file.type.startsWith("image/") && !/hei[cf]$/i.test(file.name);
  const thumb = $("fileThumb");
  thumb.replaceChildren();
  if (isImage) {
    state.previewUrl = URL.createObjectURL(file);
    thumb.append(el("img", { src: state.previewUrl, alt: "" }));
  } else {
    thumb.append(icon("file"));
  }
  $("fileName").textContent = file.name;
  $("fileSize").textContent = `${isImage ? "Photo" : file.type === "application/pdf" ? "PDF" : "Image"}, ${fmtSize(file.size)}`;
}

/* ==========================================================================
   Analyze flow
   ========================================================================== */
function normalizeAnalysis(data) {
  const d = data && typeof data === "object" ? data : {};
  return {
    doc_type: text(d.doc_type) || "document",
    summary: text(d.summary),
    amounts: Array.isArray(d.amounts) ? d.amounts : [],
    deadlines: Array.isArray(d.deadlines) ? d.deadlines : [],
    risks: Array.isArray(d.risks) ? d.risks : [],
    sources: Array.isArray(d.sources) ? d.sources : [],
  };
}

function setLoading(on) {
  state.busy = on;
  $("scan").hidden = !on;
  $("analyzeBtn").disabled = on || !state.file;
  $("analyzeBtn").classList.toggle("is-busy", on);
  $("language").disabled = on;
  $("uploadBtn").disabled = on;
  $("cameraBtn").disabled = on;
  $("removeFile").disabled = on;
  $("results").setAttribute("aria-busy", String(on));

  clearInterval(state.statusTimer);
  clearTimeout(state.wakeTimer);
  state.statusTimer = null;
  state.wakeTimer = null;
  if (!on) {
    $("scanStatus").textContent = "";
    return;
  }

  const steps = [
    "Reading your document…",
    "Finding amounts and dates…",
    "Checking for risky clauses…",
    `Writing it in ${LANGUAGES[languageValue()]}…`,
  ];
  let i = 0;
  $("scanStatus").textContent = steps[0];
  state.statusTimer = setInterval(() => {
    i = Math.min(i + 1, steps.length - 1);
    $("scanStatus").textContent = steps[i];
  }, 2200);
  state.wakeTimer = setTimeout(() => {
    clearInterval(state.statusTimer);
    state.statusTimer = null;
    if (state.busy) {
      $("scanStatus").textContent = "Server is starting, please wait about a minute...";
    }
  }, 5000);
}

async function onAnalyze() {
  if (!state.file || state.busy) return;
  setLoading(true);
  try {
    const data = await analyzeDocument(state.file, languageValue());
    renderResults(normalizeAnalysis(data), { language: languageValue() });
  } catch (err) {
    toast(err.message || "Something went wrong. Please try again.");
  } finally {
    setLoading(false);
  }
}

/* ==========================================================================
   Rendering results
   ========================================================================== */
function renderResults(analysis, { sample = false, language = "hinglish" } = {}) {
  state.analysis = analysis;
  state.chat = [];
  $("chatLog").replaceChildren();
  updateChatUI();

  $("docTitle").textContent = sentenceCase(analysis.doc_type);
  $("samplePill").hidden = !sample;
  $("resultMeta").textContent = sample ? "Sample result in Hinglish" : `Explained in ${LANGUAGES[language] || "your language"}`;

  // Summary
  const summary = $("summaryText");
  if (analysis.summary) renderRich(summary, analysis.summary);
  else summary.replaceChildren(el("p", { class: "none", text: "No summary came back for this document." }));

  // Amounts
  const amounts = $("amountsList");
  amounts.replaceChildren();
  if (!analysis.amounts.length) {
    amounts.append(el("p", { class: "none", text: "No amounts found in this document." }));
  }
  analysis.amounts.forEach((a) => {
    amounts.append(el("div", { class: "amount" }, el("dt", { text: text(a.label) }), el("dd", { text: text(a.value) })));
  });

  // Deadlines
  const deadlines = $("deadlinesList");
  deadlines.replaceChildren();
  if (!analysis.deadlines.length) {
    deadlines.append(el("li", { class: "none", text: "No deadlines found in this document." }));
  }
  analysis.deadlines.forEach((d) => deadlines.append(deadlineItem(d)));

  // Risks (highest severity first)
  const risks = $("risksList");
  risks.replaceChildren();
  if (!analysis.risks.length) {
    risks.append(el("li", { class: "none", text: "No risky clauses spotted. Still read the whole document before you sign." }));
  }
  [...analysis.risks]
    .sort((a, b) => SEVERITY_ORDER[severityOf(a)] - SEVERITY_ORDER[severityOf(b)])
    .forEach((r) => risks.append(riskItem(r)));

  // Sources
  const sources = $("sourcesList");
  sources.replaceChildren();
  const safeSources = analysis.sources.filter((s) => /^https?:\/\//i.test(text(s.url)));
  $("sourcesCard").hidden = !safeSources.length;
  safeSources.forEach((s) => sources.append(sourceItem(s)));

  // Show
  $("emptyState").hidden = true;
  $("resultsBody").hidden = false;
  const title = $("docTitle");
  title.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
  title.focus({ preventScroll: true });
}

function severityOf(risk) {
  const s = text(risk.severity).toLowerCase();
  return SEVERITY_ORDER[s] !== undefined ? s : "medium";
}

function deadlineItem(d) {
  const date = parseDate(d.date);
  const diff = date ? daysFromToday(date) : null;
  const soon = diff !== null && diff >= 0 && diff <= 7;
  const overdue = diff !== null && diff < 0;

  const tile = el(
    "div",
    { class: "datetile" + (soon ? " datetile--soon" : "") + (overdue ? " datetile--overdue" : ""), "aria-hidden": "true" },
    el("span", { class: "datetile__day", text: date ? String(date.getDate()) : "–" }),
    el("span", { class: "datetile__month", text: date ? date.toLocaleDateString("en-IN", { month: "short" }) : "" })
  );

  const meta = el("p", { class: "deadline__meta" });
  meta.append(date ? date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : text(d.date) || "No date given");
  if (diff !== null) {
    meta.append(el("span", { class: "chip" + (soon ? " chip--soon" : "") + (overdue ? " chip--overdue" : ""), text: relativeLabel(diff) }));
  }

  const button = el("button", { class: "btn btn--ghost btn--small", type: "button" }, icon("calendar"), "Add to calendar");
  button.addEventListener("click", () => addToCalendar(d, button));

  return el(
    "li",
    { class: "deadline" },
    tile,
    el("div", {}, el("h3", { class: "deadline__title", text: text(d.title) }), meta, d.action ? el("p", { class: "deadline__action", text: text(d.action) }) : null, button)
  );
}

function riskItem(r) {
  const sev = severityOf(r);
  const button = el("button", { class: "btn btn--ghost btn--small", type: "button" }, icon("mail"), "Draft email");
  button.addEventListener("click", () => openEmailDraft(r));

  return el(
    "li",
    { class: `risk risk--${sev}` },
    el("span", { class: "sev", text: SEVERITY_LABEL[sev] }),
    el("blockquote", { class: "risk__clause", text: text(r.clause) }),
    el("p", { class: "risk__why", text: text(r.why_risky) }),
    button
  );
}

function sourceItem(s) {
  let host = "";
  try { host = new URL(s.url).hostname.replace(/^www\./, ""); } catch (_) { /* ignore */ }
  return el(
    "li",
    { class: "source" },
    el(
      "a",
      { href: s.url, target: "_blank", rel: "noopener noreferrer" },
      icon("external"),
      el("span", {}, text(s.title) || host, host ? el("span", { class: "source__host", text: host }) : null)
    )
  );
}

/* ==========================================================================
   Add to calendar
   ========================================================================== */
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function addToCalendar(deadline, button) {
  if (!parseDate(deadline.date)) {
    toast("This deadline has no clear date, so it can't be added to a calendar.");
    return;
  }
  button.classList.add("is-busy");
  try {
    const blob = await requestCalendar({ title: text(deadline.title).trim() || "Deadline reminder", date: text(deadline.date), notes: text(deadline.action) });
    downloadBlob(blob, `${slug(deadline.title) || "samajh-deadline"}.ics`);
    toast("Calendar file downloaded. Open it to add the reminder.", "success");
  } catch (err) {
    toast(err.message || "Couldn't create the calendar file. Please try again.");
  } finally {
    button.classList.remove("is-busy");
  }
}

/* ==========================================================================
   Draft email modal
   ========================================================================== */
function resetCopyLabel() {
  $("copyLabel").textContent = "Copy email";
}

function openEmailDraft(risk) {
  const dialog = $("emailDialog");
  const token = ++state.emailToken;

  $("emailContext").textContent = text(risk.clause);
  $("emailLoading").hidden = false;
  $("emailFields").hidden = true;
  $("copyEmailBtn").disabled = true;
  resetCopyLabel();
  if (!dialog.open) dialog.showModal();

  const goal =
    `Politely ask the other party to change or clarify this clause: "${text(risk.clause)}". ` +
    `Why it worries me: ${text(risk.why_risky)}`;

  requestDraftEmail({ analysis: state.analysis, goal, language: languageValue() })
    .then((email) => {
      if (token !== state.emailToken) return; // dialog was closed or reopened
      $("emailSubject").value = email.subject;
      $("emailBody").value = email.body;
      $("emailLoading").hidden = true;
      $("emailFields").hidden = false;
      $("copyEmailBtn").disabled = false;
    })
    .catch((err) => {
      if (token !== state.emailToken) return;
      dialog.close();
      toast(err.message || "Couldn't write the email. Please try again.");
    });
}

async function copyText(value) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch (_) { /* fall back below */ }
  const ta = el("textarea", { "aria-hidden": "true" });
  ta.value = value;
  ta.style.cssText = "position:fixed;opacity:0;top:0;left:0";
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch (_) { /* ignore */ }
  ta.remove();
  return ok;
}

async function onCopyEmail() {
  const value = `Subject: ${$("emailSubject").value}\n\n${$("emailBody").value}`;
  if (await copyText(value)) {
    $("copyLabel").textContent = "Copied";
    setTimeout(resetCopyLabel, 2000);
  } else {
    toast("Couldn't copy automatically. Select the text and copy it by hand.");
  }
}

/* ==========================================================================
   Chat
   ========================================================================== */
function updateChatUI() {
  const lang = languageValue();
  const empty = state.chat.length === 0;
  $("chatInput").placeholder = CHAT_PLACEHOLDER[lang];
  $("chatHint").hidden = !empty;

  const chips = $("chatChips");
  chips.replaceChildren();
  if (empty) {
    CHAT_SUGGESTIONS[lang].forEach((q) => {
      const chip = el("button", { class: "suggest", type: "button", text: q });
      chip.addEventListener("click", () => sendChat(q));
      chips.append(chip);
    });
  }
}

function appendMessage(role, content) {
  const item = el("li", { class: `msg msg--${role}` });
  if (role === "assistant") {
    const body = el("div", { class: "rich" });
    renderRich(body, content);
    item.append(body);
  } else {
    item.textContent = content;
  }
  $("chatLog").append(item);
  scrollChat();
  return item;
}

function appendTyping() {
  const item = el(
    "li",
    { class: "msg msg--assistant msg--typing" },
    el("span", { class: "visually-hidden", text: "Writing a reply…" }),
    el("span"), el("span"), el("span")
  );
  $("chatLog").append(item);
  scrollChat();
  return item;
}

function scrollChat() {
  const log = $("chatLog");
  log.scrollTop = log.scrollHeight;
}

function setChatBusy(on) {
  state.chatBusy = on;
  $("chatInput").disabled = on;
  $("chatSend").disabled = on;
}

function autosize(textarea) {
  textarea.style.height = "auto";
  textarea.style.height = Math.min(textarea.scrollHeight, 140) + "px";
}

async function sendChat(rawQuestion) {
  const question = text(rawQuestion).trim();
  if (!question || state.chatBusy || !state.analysis) return;

  const history = state.chat.slice(); // everything before this question
  const bubble = appendMessage("user", question);
  state.chat.push({ role: "user", content: question });
  $("chatChips").replaceChildren();
  $("chatHint").hidden = true;
  $("chatInput").value = "";
  autosize($("chatInput"));

  const typing = appendTyping();
  setChatBusy(true);
  try {
    const reply = await requestChat({ analysis: state.analysis, history, question, language: languageValue() });
    typing.remove();
    state.chat.push({ role: "assistant", content: reply });
    appendMessage("assistant", reply || "I couldn't find an answer to that in the document.");
  } catch (err) {
    // Roll back so the person can simply press send again
    typing.remove();
    bubble.remove();
    state.chat.pop();
    $("chatInput").value = question;
    autosize($("chatInput"));
    updateChatUI();
    toast(err.message || "Couldn't get a reply. Please try again.");
  } finally {
    setChatBusy(false);
    $("chatInput").focus({ preventScroll: true });
  }
}

/* ==========================================================================
   Start over
   ========================================================================== */
function startOver() {
  state.analysis = null;
  state.chat = [];
  $("resultsBody").hidden = true;
  $("emptyState").hidden = false;
  $("chatLog").replaceChildren();
  clearFile();
  window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
}

/* ==========================================================================
   Init
   ========================================================================== */
function init() {
  $("demoBadge").hidden = !USE_MOCK;

  // Remember the language choice
  try {
    const saved = localStorage.getItem("samajh.language");
    if (saved && LANGUAGES[saved]) $("language").value = saved;
  } catch (_) { /* storage may be blocked */ }
  $("language").addEventListener("change", () => {
    try { localStorage.setItem("samajh.language", languageValue()); } catch (_) { /* ignore */ }
    updateChatUI();
  });

  // File pickers
  $("uploadBtn").addEventListener("click", () => $("fileInput").click());
  $("cameraBtn").addEventListener("click", () => $("cameraInput").click());
  [$("fileInput"), $("cameraInput")].forEach((input) => {
    input.addEventListener("change", () => {
      setFile(input.files[0]);
      input.value = ""; // allow picking the same file again
    });
  });
  $("removeFile").addEventListener("click", clearFile);

  // Drag and drop
  const sheet = $("sheet");
  ["dragenter", "dragover"].forEach((type) =>
    sheet.addEventListener(type, (e) => {
      e.preventDefault();
      if (!state.busy) sheet.classList.add("is-dragover");
    })
  );
  ["dragleave", "drop"].forEach((type) =>
    sheet.addEventListener(type, (e) => {
      e.preventDefault();
      sheet.classList.remove("is-dragover");
    })
  );
  sheet.addEventListener("drop", (e) => {
    if (!state.busy) setFile(e.dataTransfer.files[0]);
  });

  // Main actions
  $("analyzeBtn").addEventListener("click", onAnalyze);
  $("sampleBtn").addEventListener("click", () => renderResults(normalizeAnalysis(clone(MOCK_ANALYSIS)), { sample: true }));
  $("newDocBtn").addEventListener("click", startOver);

  // Modal
  const dialog = $("emailDialog");
  dialog.querySelectorAll("[data-close]").forEach((btn) => btn.addEventListener("click", () => dialog.close()));
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); }); // click on the backdrop
  dialog.addEventListener("close", () => { state.emailToken++; });
  $("copyEmailBtn").addEventListener("click", onCopyEmail);

  // Toast
  $("toastClose").addEventListener("click", hideToast);

  // Chat
  $("chatForm").addEventListener("submit", (e) => {
    e.preventDefault();
    sendChat($("chatInput").value);
  });
  $("chatInput").addEventListener("input", (e) => autosize(e.target));
  $("chatInput").addEventListener("keydown", (e) => {
    // Enter sends, Shift+Enter adds a new line. isComposing keeps Hindi keyboards (IME) working.
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendChat($("chatInput").value);
    }
  });

  // Wake backend server in the background on page load
  fetch(API_BASE + "/health").catch(() => { /* ignore */ });

  // App install (PWA) + Service Worker
  setupAppInstall();

  renderFile();
  updateChatUI();
}

let deferredInstallPrompt = null;

function setupAppInstall() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => { /* ignore */ });
  }

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    toast("Samajh app installed.", "success");
  });

  const btn = $("installAppBtn");
  if (!btn) return;
  btn.addEventListener("click", async () => {
    if (window.matchMedia("(display-mode: standalone)").matches) {
      toast("Samajh is already open as an installed app.", "success");
      return;
    }
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const { outcome } = await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      if (outcome === "accepted") toast("Installing Samajh app…", "success");
      return;
    }
    toast("Use your browser's Install App icon in the address bar, or click Download Windows App (.zip).", "success");
  });
}

init();