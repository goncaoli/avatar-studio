// Estúdio de Avatares — lógica do browser.
// Vídeo: Azure Speech Text-to-Speech Avatar (WebRTC). Sem vídeo disponível, cai para modo só voz.
const SDK = window.SpeechSDK;
const CATALOG = window.CATALOG;
const $ = (s) => document.querySelector(s);

// Cache de elementos DOM usados frequentemente
const EL = {};
function el(id) { return EL[id] || (EL[id] = document.getElementById(id)); }

const LANGS = {
  "pt-PT": { label: "Português (PT)", f: "pt-PT-RaquelNeural", m: "pt-PT-DuarteNeural" },
  "en-US": { label: "English (US)", f: "en-US-AvaMultilingualNeural", m: "en-US-AndrewMultilingualNeural" },
  "en-GB": { label: "English (UK)", f: "en-GB-SoniaNeural", m: "en-GB-RyanNeural" },
  "es-ES": { label: "Español", f: "es-ES-ElviraNeural", m: "es-ES-AlvaroNeural" },
  "fr-FR": { label: "Français", f: "fr-FR-DeniseNeural", m: "fr-FR-HenriNeural" },
  "de-DE": { label: "Deutsch", f: "de-DE-KatjaNeural", m: "de-DE-ConradNeural" },
  "it-IT": { label: "Italiano", f: "it-IT-ElsaNeural", m: "it-IT-DiegoNeural" },
  "nl-NL": { label: "Nederlands", f: "nl-NL-FennaNeural", m: "nl-NL-MaartenNeural" },
  "pt-BR": { label: "Português (BR)", f: "pt-BR-FranciscaNeural", m: "pt-BR-AntonioNeural" },
  "zh-CN": { label: "中文", f: "zh-CN-XiaoxiaoNeural", m: "zh-CN-YunxiNeural" },
  "ja-JP": { label: "日本語", f: "ja-JP-NanamiNeural", m: "ja-JP-KeitaNeural" },
  "ar-SA": { label: "العربية", f: "ar-SA-ZariyahNeural", m: "ar-SA-HamedNeural" },
  "hi-IN": { label: "हिन्दी", f: "hi-IN-SwaraNeural", m: "hi-IN-MadhurNeural" },
};
const KIND = { full: "Corpo inteiro", photo: "Retrato" };

const state = {
  avatars: [], current: null, mode: null, history: [], publicMode: false, publicEditor: false, adminMode: false,
  avatarSynth: null, pc: null, voiceSynth: null, voiceCfg: null,
  token: null, tokenAt: 0, gen: 0, chain: Promise.resolve(), listening: false, recognizer: null,
  filter: "all", backTo: "mine",
  handsFree: false, busy: false, pending: 0, lastActivity: Date.now(), kiosk: null,
};

// ---------- utilitários ----------
const api = async (url, opts = {}) => {
  const r = await fetch(url, { headers: { "Content-Type": "application/json" }, ...opts });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Erro ${r.status}`);
  return r.json();
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));
// Vozes de cada avatar. As "multilíngues" mantêm a mesma voz em todas as línguas (com o sotaque
// certo em cada uma); as outras só falam português e, nas outras línguas, usam a voz clássica dessa língua.
const ALL = Object.keys(LANGS);
const VOICES = {
  sofia:    { name: "pt-PT-Sofia:DragonLatestNeural",    gender: "female", label: "Sofia: natural, fala todas as línguas", langs: ALL },
  macerio:  { name: "pt-PT-Macerio:DragonLatestNeural",  gender: "male",   label: "Macerio: natural, fala todas as línguas", langs: ALL },
  rui:      { name: "pt-PT-Rui:MAI-Voice-2.1-Flash",     gender: "male",   label: "Rui: expressivo, só português (outras línguas usam voz nativa)", langs: ["pt-PT"] },
  harper:   { name: "pt-PT-Harper:MAI-Voice-2.1-Flash",  gender: "female", label: "Harper: expressiva, só português (outras línguas usam voz nativa)", langs: ["pt-PT"] },
  grant:    { name: "pt-PT-Grant:MAI-Voice-2.1-Flash",   gender: "male",   label: "Grant: expressivo, só português (outras línguas usam voz nativa)", langs: ["pt-PT"] },
  raquel:   { name: "pt-PT-RaquelNeural",                gender: "female", label: "Raquel: clássica, só português", langs: ["pt-PT"] },
  fernanda: { name: "pt-PT-FernandaNeural",              gender: "female", label: "Fernanda: clássica, só português", langs: ["pt-PT"] },
  duarte:   { name: "pt-PT-DuarteNeural",                gender: "male",   label: "Duarte: clássico, só português", langs: ["pt-PT"] },
};
const defaultVoice = (gender) => (gender === "male" ? "macerio" : "sofia");
const voiceOf = (a) => VOICES[a.voice] || VOICES[defaultVoice(a.gender)];
// Devolve a voz para a língua e se é preciso marcar a língua no SSML (vozes multilíngues).
function voiceFor(lang, a) {
  const v = voiceOf(a);
  if (v.langs.includes(lang)) return { name: v.name, tagLang: v.langs.length > 1 };
  return { name: (LANGS[lang] || LANGS["en-US"])[v.gender === "male" ? "m" : "f"], tagLang: false };
}
const imgOf = (a) => findLook(a)?.img || "";
const cutOf = (a) => findLook(a)?.cut || imgOf(a);
const langList = (codes) => codes.map((l) => LANGS[l]?.label || l).join(", ");
function setStatus(text, warn = false) { const s = $("#status"); s.textContent = text; s.classList.toggle("warn", warn); }

async function getToken(force = false) {
  if (force || !state.token || Date.now() - state.tokenAt > 8 * 60_000) {
    state.token = await api("/api/speech-token");
    state.tokenAt = Date.now();
    if (state.voiceCfg) state.voiceCfg.authorizationToken = state.token.token;
  }
  return state.token;
}

// ---------- navegação ----------
function show(view) {
  if (state.publicMode && !state.adminMode && view === "history") view = "catalog";
  if (state.publicMode && !state.adminMode && !state.publicEditor && view === "mine") view = "catalog";
  for (const v of ["mine", "catalog", "history", "talk"]) $("#" + v).hidden = v !== view;
  for (const t of document.querySelectorAll(".tabs [data-nav]")) t.classList.toggle("on", t.dataset.nav === view);
  if (view !== "talk") { endTalk(); state.backTo = view; }
  if (view === "mine") renderMine();
  if (view === "catalog") renderCatalog();
  if (view === "history") renderHistory();
  scrollTo(0, 0);
}
document.addEventListener("click", (e) => {
  const nav = e.target.closest("[data-nav]");
  if (nav) { e.preventDefault(); show(nav.dataset.nav === "back" ? state.backTo : nav.dataset.nav); }
});

// ---------- os meus avatares ----------
async function renderMine() {
  state.avatars = await api("/api/avatars");
  const list = $("#cards");
  list.innerHTML = state.avatars.length ? "" : `<li><span class="empty">Ainda não criou nenhum avatar. Escolha uma cara no catálogo para começar.</span></li>`;
  for (const a of state.avatars) {
    const el = document.createElement("li");
    const docs = a.docs?.length ? `, ${a.docs.length} documento${a.docs.length > 1 ? "s" : ""} de conhecimento` : "";
    el.innerHTML = `
      <div class="face"><img src="${imgOf(a)}" alt=""></div>
      <div>
        <h3>${esc(a.name)}</h3>
        <p class="role">${esc(a.role || KIND[a.kind] || "")}</p>
        <p class="langs">${esc(langList(a.languages))}${esc(docs)}</p>
      </div>
      <div class="acts">
        <a class="kiosk-link" href="?quiosque=${encodeURIComponent(a.id)}" target="_blank" rel="noopener">Modo quiosque</a>
        <button class="ghost" data-edit>Editar</button>
        <button data-talk>Conversar</button>
      </div>`;
    el.querySelector("[data-talk]").onclick = () => startTalk(a);
    el.querySelector("[data-edit]").onclick = () => openEditor(a);
    list.append(el);
  }
}

// ---------- catálogo ----------
const FILTERS = { all: "Todos", female: "Mulheres", male: "Homens" };
$("#filters").innerHTML = Object.entries(FILTERS).map(([k, v]) => `<button class="pill" data-f="${k}">${v}</button>`).join("");
$("#filters").onclick = (e) => { const b = e.target.closest("[data-f]"); if (b) { state.filter = b.dataset.f; renderCatalog(); } };

let lineupShown = false;
function renderCatalog() {
  // Avatares de corpo inteiro lado a lado no mesmo palco.
  const full = CATALOG.filter((c) => c.kind === "full");
  const lineup = $("#lineup");
  lineup.style.setProperty("--n", full.length);
  lineup.innerHTML = full.map((c, i) => `
    <button class="cast" data-id="${c.id}" style="--i:${i}" aria-label="Conversar com ${esc(c.name)}">
      <img src="${c.cut}" alt="" onerror="this.src='${c.img}'">
      <span class="plate">${esc(c.name)}<small>Conversar</small></span>
    </button>`).join("");
  // A entrada em cena só acontece na primeira vez que o catálogo abre.
  lineup.classList.toggle("enter", !lineupShown);
  lineupShown = true;
  const f = state.filter;
  for (const b of document.querySelectorAll("#filters .pill")) b.classList.toggle("on", b.dataset.f === f);
  const list = CATALOG.filter((c) => c.kind === "photo" && (f === "all" || c.gender === f));
  $("#count").textContent = `${list.length}`;
  $("#grid").innerHTML = list.map((c) => `
    <button class="tile" data-id="${c.id}">
      <span class="pic"><img src="${c.img}" alt="${esc(c.name)}" loading="lazy"></span>
      <span class="nm">${esc(c.name)}</span>
      ${c.label ? `<span class="sub">${esc(c.label)}</span>` : ""}
    </button>`).join("");
}
$("#grid").onclick = (e) => {
  const t = e.target.closest(".tile");
  if (t) openLook(CATALOG.find((c) => c.id === t.dataset.id));
};
$("#lineup").onclick = (e) => {
  const t = e.target.closest(".cast");
  if (t) openLook(CATALOG.find((c) => c.id === t.dataset.id));
};

function openLook(c) {
  const d = $("#lookDlg");
  $("#useBtn").hidden = state.publicMode && !state.adminMode && !state.publicEditor;
  d.querySelector("img").src = c.img;
  d.querySelector("#lookDlgTitle").textContent = c.name;
  d.querySelector(".meta").textContent = `${KIND[c.kind]}${c.label ? ", " + c.label.toLowerCase() : ""}, com voz ${c.gender === "male" ? "masculina" : "feminina"}.`;
  $("#tryBtn").onclick = () => { d.close(); startTalk(previewAvatar(c)); };
  $("#useBtn").onclick = () => { d.close(); openEditor(null, c); };
  d.showModal();
}
$("#lookClose").onclick = () => $("#lookDlg").close();

// Avatar temporário para experimentar uma aparência sem o guardar.
function previewAvatar(c) {
  return {
    id: "preview", name: c.name, role: "Demonstração", character: c.character, style: c.style,
    kind: c.kind, model: c.model, gender: c.gender,
    languages: ["pt-PT", "en-US", "es-ES", "fr-FR"],
    greeting: `Olá, sou ${c.gender === "male" ? "o" : "a"} ${c.name}. Fale comigo em qualquer língua.`,
    instructions: "És um avatar de demonstração simpático. Apresenta-te, responde a perguntas gerais e mostra que falas várias línguas.",
    knowledge: "",
  };
}

// ---------- editor ----------
$("#langChecks").innerHTML = Object.entries(LANGS)
  .map(([code, l]) => `<label><input type="checkbox" value="${code}"> ${l.label}</label>`).join("");
$("#lookPick").innerHTML = CATALOG.map((c) =>
  `<button type="button" data-id="${c.id}" title="${esc(c.name + (c.label ? ", " + c.label.toLowerCase() : ""))}"><img src="${c.img}" alt="" loading="lazy"></button>`).join("");

let editing = null;
let pickedLook = null;
function pickLook(c) {
  pickedLook = c;
  for (const b of document.querySelectorAll("#lookPick button")) b.classList.toggle("on", b.dataset.id === c.id);
  $("#lookName").textContent = `${c.name}${c.label ? ", " + c.label.toLowerCase() : ""} (${KIND[c.kind].toLowerCase()})`;
  // Ao trocar de cara, a voz acompanha o género (se a voz escolhida não combinar).
  const f = $("#editForm").elements;
  if (VOICES[f.voice.value]?.gender !== c.gender) f.voice.value = defaultVoice(c.gender);
  f.gender.value = VOICES[f.voice.value].gender;
}

// Vozes no editor, agrupadas por género; "Ouvir" diz a saudação (ou uma frase de exemplo).
$("#voiceSel").innerHTML = ["female", "male"].map((g) =>
  `<optgroup label="${g === "female" ? "Femininas" : "Masculinas"}">` +
  Object.entries(VOICES).filter(([, v]) => v.gender === g).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join("") +
  "</optgroup>").join("");
$("#voiceSel").onchange = () => { $("#editForm").elements.gender.value = VOICES[$("#voiceSel").value].gender; };
let trying = null;
$("#voiceTry").onclick = async () => {
  const f = $("#editForm").elements;
  const b = $("#voiceTry");
  if (trying) { trying.pause(); trying = null; b.textContent = "Ouvir"; return; }
  const name = f.name.value.trim() || "o seu avatar";
  const text = f.greeting.value.trim() || `Olá! Eu sou ${name}. Em que posso ajudar?`;
  b.textContent = "A preparar…";
  try {
    const tok = await getToken();
    const cfg = SDK.SpeechConfig.fromAuthorizationToken(tok.token, tok.region);
    cfg.speechSynthesisOutputFormat = SDK.SpeechSynthesisOutputFormat.Audio24Khz48KBitRateMonoMp3;
    const synth = new SDK.SpeechSynthesizer(cfg, null);
    const data = await new Promise((ok, fail) => synth.speakSsmlAsync(ssml(forSpeech(text), "pt-PT", { voice: f.voice.value }),
      (r) => { synth.close(); r.reason === SDK.ResultReason.SynthesizingAudioCompleted ? ok(r.audioData) : fail(new Error(r.errorDetails)); },
      (e) => { synth.close(); fail(new Error(e)); }));
    trying = new Audio(URL.createObjectURL(new Blob([data], { type: "audio/mpeg" })));
    trying.onended = () => { trying = null; b.textContent = "Ouvir"; };
    b.textContent = "Parar";
    await trying.play();
  } catch (e) { b.textContent = "Ouvir"; $("#docMsg").textContent = "Não foi possível tocar a voz: " + e.message; }
};
$("#editor").addEventListener("close", () => { if (trying) { trying.pause(); trying = null; $("#voiceTry").textContent = "Ouvir"; } });
$("#lookPick").onclick = (e) => {
  const b = e.target.closest("button");
  if (b) pickLook(CATALOG.find((c) => c.id === b.dataset.id));
};

function openEditor(a, look) {
  editing = a;
  const f = $("#editForm");
  f.reset();
  $("#editTitle").textContent = a ? `Editar ${a.name}` : "Novo avatar";
  $("#delBtn").hidden = !a;
  const anonymousEditor = state.publicMode && state.publicEditor && !state.adminMode;
  $("#docsArea").hidden = anonymousEditor;
  $(".integration-fs").hidden = anonymousEditor;
  const c = look || (a && findLook(a)) || CATALOG[0];
  const v = a || { name: look ? c.name : "", role: "", languages: ["pt-PT", "en-US"], greeting: "", instructions: "", knowledge: "" };
  for (const k of ["name", "role", "greeting", "instructions", "knowledge"]) f.elements[k].value = v[k] || "";
  pickLook(c);
  if (a) {
    f.elements.voice.value = VOICES[a.voice] ? a.voice : defaultVoice(a.gender);
    f.elements.gender.value = VOICES[f.elements.voice.value].gender;
  }
  for (const cb of f.querySelectorAll("#langChecks input")) cb.checked = v.languages.includes(cb.value);
  pendingDocs = [];
  $("#docMsg").textContent = "";
  renderDocs();
  loadIntegrationToForm(a?.integration || null);
  $("#editor").showModal();
  $("#lookPick button.on")?.scrollIntoView({ block: "nearest", inline: "center" });
}
$("#cancelBtn").onclick = () => $("#editor").close();
$("#delBtn").onclick = async () => {
  if (!editing) return;
  $("#docMsg").textContent = `Tem a certeza que quer apagar ${editing.name}?`;
  const confirmed = document.createElement("span");
  confirmed.innerHTML = ` <button type="button" id="delConfirm" class="danger">Confirmar</button> <button type="button" id="delCancel" class="ghost">Cancelar</button>`;
  $("#docMsg").append(confirmed);
  $("#delConfirm").onclick = async () => {
    await api(`/api/avatars/${editing.id}`, { method: "DELETE" });
    $("#editor").close(); show("mine");
  };
  $("#delCancel").onclick = () => { $("#docMsg").textContent = ""; };
};
$("#editForm").onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target.elements;
  // Mantém a ordem das línguas: as já escolhidas primeiro, depois as novas.
  const checked = [...document.querySelectorAll("#langChecks input:checked")].map((c) => c.value);
  const prev = editing?.languages || [];
  const languages = [...prev.filter((l) => checked.includes(l)), ...checked.filter((l) => !prev.includes(l))];
  if (!languages.length) { $("#docMsg").textContent = "Escolha pelo menos uma língua."; return; }
  if (languages.length > 10) { $("#docMsg").textContent = "Máximo de 10 línguas."; return; }
  const c = pickedLook;
  const body = {
    name: f.name.value, role: f.role.value, gender: VOICES[f.voice.value].gender, voice: f.voice.value,
    character: c.character, style: c.style, kind: c.kind, model: c.model,
    languages, greeting: f.greeting.value, instructions: f.instructions.value, knowledge: f.knowledge.value,
    integration: getIntegrationFromForm(),
  };
  const saveBtn = $("#saveBtn");
  saveBtn.disabled = true;
  try {
    const saved = await api(editing ? `/api/avatars/${editing.id}` : "/api/avatars", { method: editing ? "PUT" : "POST", body: JSON.stringify(body) });
    // Documentos juntados antes de o avatar existir: envia-os agora.
    const failed = [];
    for (const [i, d] of pendingDocs.entries()) {
      $("#docMsg").textContent = `A guardar documentos (${i + 1} de ${pendingDocs.length})…`;
      try { await api(`/api/avatars/${saved.id}/docs`, { method: "POST", body: JSON.stringify(d.payload) }); }
      catch (err) { failed.push(`${d.name}: ${err.message}`); }
    }
    pendingDocs = [];
    if (failed.length) {
      // O avatar ficou guardado; mostra o que falhou e passa a editar o avatar criado.
      editing = { ...saved, docs: (await api("/api/avatars")).find((x) => x.id === saved.id)?.docs || [] };
      $("#editTitle").textContent = `Editar ${saved.name}`;
      $("#delBtn").hidden = false;
      renderDocs();
      $("#docMsg").textContent = "Avatar guardado, mas alguns documentos falharam: " + failed.join("; ");
      return;
    }
    $("#editor").close(); show("mine");
  } catch (err) {
    $("#docMsg").textContent = "Não foi possível guardar: " + err.message;
  } finally {
    saveBtn.disabled = false;
  }
};
$("#editor").addEventListener("close", () => { if (!$("#mine").hidden) renderMine(); });

// ---------- documentos de conhecimento ----------
// Num avatar novo, os documentos ficam em espera (pendingDocs) e são enviados ao guardar.
let pendingDocs = [];
function renderDocs() {
  const saved = (editing?.docs || []).map((d) => `<li><span class="doc-ico">${d.source === "web" ? "🌐" : "📄"}</span><span class="doc-name" title="${esc(d.name)}">${esc(d.name)}</span>
        <span class="muted">${Math.max(1, Math.round(d.chars / 1000))} mil carateres</span>
        <button type="button" class="link" data-del="${d.id}" aria-label="Remover">Remover</button></li>`);
  const waiting = pendingDocs.map((d, i) => `<li class="pending"><span class="doc-ico">${d.payload.url ? "🌐" : "📄"}</span><span class="doc-name" title="${esc(d.name)}">${esc(d.name)}</span>
        <span class="muted">${d.payload.text ? Math.max(1, Math.round(d.payload.text.length / 1000)) + " mil carateres, " : ""}guarda-se com o avatar</span>
        <button type="button" class="link" data-unq="${i}" aria-label="Remover">Remover</button></li>`);
  const all = [...saved, ...waiting];
  $("#docList").innerHTML = all.length ? all.join("") : `<li class="muted">Ainda sem documentos.</li>`;
}
$("#docList").onclick = async (e) => {
  const q = e.target.closest("[data-unq]");
  if (q) { pendingDocs.splice(+q.dataset.unq, 1); return renderDocs(); }
  const b = e.target.closest("[data-del]");
  if (!b || !editing) return;
  await api(`/api/avatars/${editing.id}/docs/${b.dataset.del}`, { method: "DELETE" });
  editing.docs = editing.docs.filter((d) => d.id !== b.dataset.del);
  renderDocs();
};

const loadScript = (src) => new Promise((ok, fail) => {
  if (document.querySelector(`script[src="${src}"]`)) return ok();
  const s = Object.assign(document.createElement("script"), {
    src, crossOrigin: "anonymous",
    onload: ok, onerror: () => fail(new Error("Não carregou " + src))
  });
  document.head.append(s);
});
const PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/";
const MAMMOTH = "https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js";

// Extrai texto do ficheiro no browser (PDF via pdf.js, Word via mammoth).
async function fileToText(file) {
  const ext = file.name.split(".").pop().toLowerCase();
  if (ext === "pdf") {
    await loadScript(PDFJS + "pdf.min.js");
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.js";
    const pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const c = await (await pdf.getPage(i)).getTextContent();
      pages.push(c.items.map((it) => it.str + (it.hasEOL ? "\n" : " ")).join(""));
    }
    return pages.join("\n\n");
  }
  if (ext === "docx") {
    await loadScript(MAMMOTH);
    return (await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value;
  }
  return file.text();
}

async function addDoc(payload, label) {
  if (!editing) {
    // Avatar ainda não existe: fica em espera até guardar.
    if (payload.text !== undefined && payload.text.trim().length < 20) {
      $("#docMsg").textContent = `${label}: não foi possível extrair texto deste documento.`;
      return;
    }
    pendingDocs.push({ name: payload.url || label, payload });
    renderDocs();
    $("#docMsg").textContent = `${label} adicionado. Fica guardado quando guardar o avatar.`;
    return;
  }
  $("#docMsg").textContent = `A processar ${label}…`;
  try {
    const doc = await api(`/api/avatars/${editing.id}/docs`, { method: "POST", body: JSON.stringify(payload) });
    editing.docs = [...(editing.docs || []), doc];
    renderDocs();
    $("#docMsg").textContent = `${label} adicionado.`;
  } catch (e) { $("#docMsg").textContent = `${label}: ${e.message}`; }
}
$("#docFiles").onchange = async (e) => {
  for (const f of [...e.target.files]) {
    try { await addDoc({ name: f.name, text: await fileToText(f) }, f.name); }
    catch (err) { $("#docMsg").textContent = `${f.name}: não foi possível ler (${err.message}).`; }
  }
  e.target.value = "";
};
$("#docUrlBtn").onclick = async () => {
  const url = $("#docUrl").value.trim();
  if (!url) return;
  await addDoc({ url }, "Página");
  $("#docUrl").value = "";
};

// ---------- conversa ----------
async function startTalk(a) {
  endTalk();
  state.current = a; state.history = []; state.chain = Promise.resolve();
  state.sid = crypto.randomUUID(); state.startedAt = new Date().toISOString();
  for (const v of ["mine", "catalog", "history"]) $("#" + v).hidden = true;
  for (const t of document.querySelectorAll(".tabs [data-nav]")) t.classList.remove("on");
  $("#talk").hidden = false;
  scrollTo(0, 0);
  $("#talkName").textContent = a.name;
  $("#talkRole").textContent = a.role || "";
  $("#log").innerHTML = "";
  $("#poster").src = cutOf(a);
  $("#stage").classList.toggle("square", a.kind === "photo");
  $("#stage").classList.toggle("tall", a.kind !== "photo");
  $("#stage").classList.remove("keyed");
  $("#sceneSel").parentElement.hidden = a.kind === "photo"; // retratos não têm cenário
  $("#subs").hidden = true;
  $("#placeholder").hidden = false;
  $("#video").srcObject = null;
  $("#stageMsg").textContent = "A ligar o avatar…";
  $("#modeBadge").textContent = "";
  $("#langSel").innerHTML = `<option value="auto">Automática</option>` +
    a.languages.map((l) => `<option value="${l}">${LANGS[l]?.label || l}</option>`).join("");

  try {
    const tok = await getToken(true);
    if (tok.ice) {
      try { await startVideo(tok, a); state.mode = "video"; }
      catch (e) {
        console.warn("Avatar de vídeo indisponível:", e);
        state.mode = "voice";
        addMsg("sys", "Vídeo indisponível: " + (e?.message || e));
      }
    } else state.mode = "voice";
  } catch (e) {
    $("#stageMsg").textContent = "Não foi possível ligar ao Azure Speech: " + e.message;
    addMsg("sys", "Sem voz. Pode escrever mensagens na mesma.");
    state.mode = "text";
  }
  if (state.current !== a) return; // saiu entretanto

  if (state.mode === "voice") {
    $("#stageMsg").textContent = "Modo só voz";
    $("#modeBadge").textContent = "Só voz";
    setStatus(state.token?.ice ? "O vídeo não ligou: a usar só voz (ver detalhe na conversa)" : `Região ${state.token?.region} sem avatar de vídeo: a usar só voz`, true);
  } else if (state.mode === "video") {
    $("#modeBadge").textContent = KIND[a.kind] || "Vídeo";
    setStatus(`Vídeo em direto (${state.token.region})`);
  }
  if (a.greeting) {
    addMsg("assistant", a.greeting, a.languages[0]);
    state.history.push({ role: "assistant", content: a.greeting });
    speak(a.greeting, a.languages[0]);
  }
  state.lastActivity = Date.now();
  // No quiosque a conversa é sempre por voz.
  if (state.kiosk && state.mode !== "text") startListening();
}

// ---------- ecrã inteiro e modo quiosque ----------
function enterKiosk() {
  document.body.classList.add("kiosk");
  document.documentElement.requestFullscreen?.().catch(() => {});
}
function exitKiosk() {
  document.body.classList.remove("kiosk");
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
$("#fsBtn").onclick = () => (document.body.classList.contains("kiosk") ? exitKiosk() : enterKiosk());
document.addEventListener("fullscreenchange", () => {
  // Esc sai do ecrã inteiro; no quiosque dedicado volta ao ecrã de entrada.
  if (!document.fullscreenElement && document.body.classList.contains("kiosk") && !state.kiosk) exitKiosk();
});

// Quiosque dedicado (?quiosque=<id>): ecrã de entrada, conversa por voz e regresso automático após inatividade.
async function openKiosk(id) {
  const list = await api("/api/avatars");
  const a = list.find((x) => x.id === id);
  if (!a) return false;
  state.kiosk = a;
  document.body.classList.add("kiosk", "kiosk-only");
  $("#attractImg").src = cutOf(a);
  $("#attractName").textContent = a.name;
  $("#attractRole").textContent = a.role || "";
  $("#attractLangs").textContent = "Fala " + langList(a.languages);
  showAttract();
  return true;
}
function showAttract() {
  endTalk();
  for (const v of ["mine", "catalog", "history", "talk"]) $("#" + v).hidden = true;
  $("#attract").hidden = false;
}
$("#attractBtn").onclick = () => {
  $("#attract").hidden = true;
  document.documentElement.requestFullscreen?.().catch(() => {});
  startTalk(state.kiosk);
};
// Sem ninguém a falar durante 90 s, termina a sessão (poupa minutos de vídeo) e volta ao ecrã de entrada.
const _kioskTimer = setInterval(() => {
  if (!state.kiosk || !state.current) return;
  if (state.pending || state.busy || state.reconnecting) return;
  if (Date.now() - state.lastActivity > 90_000) showAttract();
}, 5000);

async function startVideo(tok, a, portrait = false) {
  // A Azure demora ~1 min a libertar uma sessão fechada: se não houver lugar, espera e tenta de novo.
  for (let attempt = 1; ; attempt++) {
    try { return await connectVideo(tok, a, portrait); }
    catch (e) {
      // Alguns estilos (ex.: lisa business/coach) só existem em vídeo vertical 1080x1920.
      if (!portrait && /resolution/i.test(e.message)) { portrait = true; attempt--; continue; }
      if (!e.throttled || attempt >= 6 || state.current !== a) throw e;
      for (let s = 15; s > 0; s--) {
        if (state.current !== a) throw e;
        $("#stageMsg").textContent = `À espera de um lugar livre no serviço de vídeo… (${s} s)`;
        await new Promise((r) => setTimeout(r, 1000));
      }
      $("#stageMsg").textContent = "A ligar o avatar…";
      tok = await getToken(true);
    }
  }
}

// A Azure fecha o vídeo após uns minutos sem falar. Religa sem perder a conversa.
function reconnectVideo() {
  const a = state.current;
  if (!a || state.mode !== "video") return Promise.resolve();
  if (state.reconnecting) return state.reconnecting;
  state.reconnecting = (async () => {
    $("#placeholder").hidden = false;
    $("#stageMsg").textContent = "A religar o avatar…";
    $("#stage").classList.remove("live", "keyed");
    keyLoop++;
    try { state.avatarSynth?.close(); } catch {}
    try { state.pc?.close(); } catch {}
    state.avatarSynth = null; state.pc = null;
    await startVideo(await getToken(true), a);
    if (state.current !== a) { try { state.avatarSynth?.close(); state.pc?.close(); } catch {} return; }
    state.lost = false;
  })().catch((e) => {
    console.warn("Religar:", e);
    $("#stageMsg").innerHTML = `Não foi possível religar o vídeo. <button id="reconnect">Tentar de novo</button>`;
    $("#reconnect").onclick = () => reconnectVideo();
  }).finally(() => { state.reconnecting = null; });
  return state.reconnecting;
}

async function connectVideo(tok, a, portrait) {
  const cfg = SDK.SpeechConfig.fromAuthorizationToken(tok.token, tok.region);
  let ac;
  if (a.kind === "photo") {
    // Retratos são gerados a 512x512. Sem formato explícito o vasa-2 estica para 1920x1080;
    // pedir mais de 512 só aumenta a imagem no servidor e, com ~400 kbps, fica desfocada.
    const vf = new SDK.AvatarVideoFormat("H264", 3500000, 640, 640);
    ac = new SDK.AvatarConfig(a.character, a.style || undefined, a.model === "vasa-2" ? vf : undefined);
    ac.photoAvatarBaseModel = a.model || "vasa-1";
  } else {
    // A pessoa ocupa só o centro do vídeo 1920x1080: cortar no servidor (moldura 4:5, 864x1080) e
    // subir o bitrate dá os bits todos à pessoa e evita que a luz "pulse" a cada imagem-chave.
    const vf = portrait
      ? new SDK.AvatarVideoFormat("H264", 4000000, 1080, 1920)
      : new SDK.AvatarVideoFormat("H264", 4000000, 1920, 1080);
    if (!portrait) vf.setCropRange(new SDK.Coordinate(528, 0), new SDK.Coordinate(1392, 1080));
    ac = new SDK.AvatarConfig(a.character, a.style || undefined, vf);
    ac.backgroundColor = "#00FF00FF"; // fundo verde, recortado no browser para mostrar o cenário
  }
  const pc = new RTCPeerConnection({
    iceServers: [{ urls: [tok.ice.Urls[0]], username: tok.ice.Username, credential: tok.ice.Password }],
  });
  pc.ontrack = (ev) => {
    if (ev.track.kind === "video") {
      $("#video").srcObject = ev.streams[0];
      $("#video").onplaying = () => {
        // ?semrecorte mostra o vídeo original da Azure (diagnóstico: separa problemas do vídeo e do recorte).
        // Retratos não têm fundo verde, mas passam pelo canvas para estabilizar a luz.
        if (!new URLSearchParams(location.search).has("semrecorte")) startKeying(a.kind !== "photo");
        // Pequena espera para o primeiro fotograma recortado; depois aparece com transição.
        setTimeout(() => { $("#placeholder").hidden = true; $("#stage").classList.add("live"); }, a.kind !== "photo" ? 250 : 0);
      };
    } else $("#audio").srcObject = ev.streams[0];
  };
  pc.oniceconnectionstatechange = () => {
    if (["disconnected", "failed"].includes(pc.iceConnectionState) && state.pc === pc && !state.reconnecting) {
      state.lost = true;
      keyLoop++;
      // Fecha já a sessão perdida: o lugar no serviço de vídeo começa a libertar-se agora.
      try { state.avatarSynth?.close(); } catch {}
      state.avatarSynth = null;
      $("#stage").classList.remove("live");
      $("#placeholder").hidden = false;
      $("#stageMsg").innerHTML = `O vídeo foi pausado por inatividade e volta na próxima pergunta. <button id="reconnect">Religar já</button>`;
      $("#reconnect").onclick = () => reconnectVideo();
    }
  };
  pc.addTransceiver("video", { direction: "sendrecv" });
  pc.addTransceiver("audio", { direction: "sendrecv" });
  const synth = new SDK.AvatarSynthesizer(cfg, ac);
  const r = await synth.startAvatarAsync(pc);
  if (r.reason !== SDK.ResultReason.SynthesizingAudioCompleted) {
    synth.close(); pc.close();
    const why = SDK.CancellationDetails.fromResult(r)?.errorDetails || r.errorDetails || "";
    if (/4429|throttled/i.test(why)) throw Object.assign(new Error("demasiadas sessões de vídeo abertas ao mesmo tempo. Feche outras conversas (noutros separadores) e tente de novo dentro de um minuto."), { throttled: true });
    throw new Error(why || "Falha ao iniciar avatar");
  }
  state.avatarSynth = synth; state.pc = pc;
}

// Recorta o fundo verde do vídeo para um canvas transparente (o cenário fica por trás, em CSS).
// Corta ao centro numa moldura 4:5, onde está o avatar.
// Também estabiliza a luz: o vídeo da Azure alterna entre dois níveis de luminosidade (~4%) de poucos
// em poucos segundos, em toda a imagem ao mesmo tempo. Cada fotograma é puxado para a média dos últimos segundos.
let keyLoop = 0;
function startKeying(keyGreen = true) {
  const v = $("#video"), cv = $("#canvas");
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  const loop = ++keyLoop;
  $("#stage").classList.add("keyed");
  const LO = 28, HI = 90, SPAN = HI - LO;
  const lut = new Uint8ClampedArray(256);
  let avg = 0, lastT = 0;
  const frame = () => {
    if (loop !== keyLoop) return;
    const vw = v.videoWidth, vh = v.videoHeight;
    if (vw && vh) {
      const w = vw > vh ? Math.round(vh * 0.8) : vw;
      const x = Math.round((vw - w) / 2);
      if (cv.width !== w || cv.height !== vh) { cv.width = w; cv.height = vh; }
      ctx.drawImage(v, x, 0, w, vh, 0, 0, w, vh);
      const img = ctx.getImageData(0, 0, w, vh), d = img.data;

      // Luminosidade média da pessoa (amostra de 1 em cada 16 píxeis; ignora o fundo verde).
      let s = 0, n = 0;
      for (let i = 0; i < d.length; i += 64) {
        const r = d[i], g = d[i + 1], b = d[i + 2];
        if (!keyGreen || g - (r > b ? r : b) <= LO) { s += r * 54 + g * 183 + b * 19; n++; }
      }
      const now = performance.now(), mean = n ? s / n / 256 : 0;
      if (mean > 8) {
        // Média móvel com ~4 s de memória; recomeça se houve uma pausa longa.
        const dt = now - lastT;
        avg = !avg || dt > 1000 ? mean : avg + (mean - avg) * (1 - Math.exp(-dt / 2500));
        lastT = now;
        const gain = Math.min(1.08, Math.max(0.92, avg / mean));
        for (let c = 0; c < 256; c++) lut[c] = c * gain + 0.5;
      } else for (let c = 0; c < 256; c++) lut[c] = c;

      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2];
        const m = r > b ? r : b, k = g - m;
        if (!keyGreen || k <= LO) { d[i] = lut[r]; d[i + 1] = lut[g]; d[i + 2] = lut[b]; continue; } // pessoa
        // Só é fundo o que é claramente verde: o verde tem de passar o maior de vermelho/azul por uma
        // margem larga. Pele, cabelo e roupa ficam intactos.
        if (k >= HI && g > 90) { d[i + 3] = 0; continue; }       // fundo verde
        d[i] = lut[r]; d[i + 1] = lut[m]; d[i + 2] = lut[b];     // margem: tira o reflexo verde
        d[i + 3] = Math.round(255 * (1 - (k - LO) / SPAN));      // e fica semitransparente
      }
      ctx.putImageData(img, 0, 0);
    }
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(frame); else requestAnimationFrame(frame);
  };
  frame();
}

// Cenário do palco (guardado neste browser).
const sceneSel = $("#sceneSel");
try { sceneSel.value = localStorage.getItem("scene2") || "capgemini"; } catch {}
if (!sceneSel.value) sceneSel.value = "capgemini";
const applyScene = () => { $("#stage").dataset.scene = sceneSel.value; try { localStorage.setItem("scene2", sceneSel.value); } catch {} };
sceneSel.onchange = applyScene;
applyScene();

// Legenda da frase que o avatar está a dizer.
let subsTimer = 0;
function showSubs(text) {
  clearTimeout(subsTimer);
  $("#subs").textContent = text;
  $("#subs").hidden = false;
  subsTimer = setTimeout(() => { $("#subs").hidden = true; }, 2500 + text.length * 70);
}

function endTalk() {
  keyLoop++;
  // Marca o fim da conversa no histórico (só existe se houve pelo menos uma pergunta).
  if (!state.publicMode && state.sid && state.history.some((m) => m.role === "user")) navigator.sendBeacon(`/api/conversations/${state.sid}/end`);
  state.sid = null;
  state.abort?.abort();
  stopSpeaking();
  stopListening();
  state.busy = false;
  $("#stateTag").hidden = true;
  $("#stage").classList.remove("live");
  try { state.avatarSynth?.close(); } catch {}
  try { state.pc?.close(); } catch {}
  try { state.voiceSynth?.close(); } catch {}
  Object.assign(state, { current: null, mode: null, avatarSynth: null, pc: null, voiceSynth: null, voiceCfg: null, recognizer: null, handsFree: false, lost: false });
  for (const b of [$("#micBtn"), $("#kMic")]) {
    b.classList.remove("listening");
    b.setAttribute("aria-pressed", "false");
    b.setAttribute("aria-label", "Falar");
  }
  setStatus("");
}

// ---------- falar ----------
function ssml(text, lang, avatar = state.current) {
  const v = voiceFor(lang, avatar);
  const body = v.tagLang ? `<lang xml:lang="${lang}">${esc(text)}</lang>` : esc(text);
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="http://www.w3.org/2001/mstts" xml:lang="${lang}">` +
    `<voice name="${v.name}"><mstts:leadingsilence-exact value="0"/>${body}</voice></speak>`;
}

// Prepara o texto para ser dito: sem parênteses, listas, quebras de linha nem símbolos de formatação.
function forSpeech(text) {
  return text
    .replace(/[*_#`>]/g, "")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/\s*\(([^)]*)\)/g, ", $1,")
    .replace(/\s*[\r\n]+\s*/g, " ")
    .replace(/,\s*([.,!?;:])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

async function synthVoice(text, lang) {
  const tok = await getToken();
  if (!state.voiceSynth) {
    state.voiceCfg = SDK.SpeechConfig.fromAuthorizationToken(tok.token, tok.region);
    state.voiceCfg.speechSynthesisOutputFormat = SDK.SpeechSynthesisOutputFormat.Audio24Khz48KBitRateMonoMp3;
    state.voiceSynth = new SDK.SpeechSynthesizer(state.voiceCfg, null);
  }
  return new Promise((ok, fail) => state.voiceSynth.speakSsmlAsync(ssml(text, lang),
    (r) => r.reason === SDK.ResultReason.SynthesizingAudioCompleted ? ok(r.audioData) : fail(new Error(r.errorDetails)), fail));
}

function playAudio(buf, gen) {
  return new Promise((ok) => {
    if (gen !== state.gen) return ok();
    const el = $("#audio");
    el.srcObject = null;
    el.src = URL.createObjectURL(new Blob([buf], { type: "audio/mpeg" }));
    $("#stage").classList.add("speaking");
    const done = () => { $("#stage").classList.remove("speaking"); URL.revokeObjectURL(el.src); ok(); };
    el.onended = done; el.onpause = done; el.onerror = done;
    el.play().catch(done);
  });
}

// Fila de frases: em modo voz a síntese da frase seguinte começa enquanto a anterior toca.
function speak(text, lang) {
  text = forSpeech(text);
  if (!text || state.mode === "text" || !state.mode) return;
  const gen = state.gen;
  state.pending++;
  refreshState();
  const done = () => { if (gen === state.gen) { state.pending = Math.max(0, state.pending - 1); state.lastActivity = state.spokeAt = Date.now(); refreshState(); } };
  if (state.mode === "video") {
    state.chain = state.chain.then(() => (state.lost ? reconnectVideo() : null)).then(() => {
      if (gen !== state.gen || !state.avatarSynth) return;
      showSubs(text);
      return state.avatarSynth.speakSsmlAsync(ssml(text, lang));
    }).catch(console.warn).finally(done);
  } else {
    const audio = synthVoice(text, lang).catch((e) => { console.warn(e); return null; });
    state.chain = state.chain.then(async () => { const b = await audio; if (b && gen === state.gen) { showSubs(text); await playAudio(b, gen); } }).finally(done);
  }
}

// Indicador no palco: a ouvir / a pensar / a falar.
function refreshState() {
  const tag = $("#stateTag");
  const s = state.pending > 0 ? "speaking" : state.busy ? "thinking" : state.handsFree ? "listening" : "";
  tag.hidden = !s || !state.current;
  tag.dataset.s = s;
  tag.textContent = { speaking: "A falar", thinking: "A pensar…", listening: "A ouvir" }[s] || "";
  for (const b of [$("#micBtn"), $("#kMic")]) {
    b.classList.toggle("listening", state.handsFree);
    b.setAttribute("aria-pressed", state.handsFree ? "true" : "false");
    b.setAttribute("aria-label", state.handsFree ? "Parar de ouvir" : "Falar");
  }
  $("#micHint").textContent = state.handsFree ? "A ouvir. Toque para pausar" : "Toque para conversar";
}

function stopSpeaking() {
  state.gen++;
  state.pending = 0;
  $("#subs").hidden = true;
  state.chain = Promise.resolve();
  if (state.current) refreshState();
  if (state.avatarSynth) state.avatarSynth.stopSpeakingAsync().catch(() => {});
  const el = $("#audio");
  if (el.src) el.pause();
}
$("#stopBtn").onclick = stopSpeaking;
addEventListener("keydown", (e) => { if (e.key === "Escape" && state.current) stopSpeaking(); });

// ---------- ouvir (mãos-livres) ----------
// Reconhecimento contínuo: depois de ligado, a pessoa fala quando quiser e o avatar responde.
// Enquanto o avatar fala ou pensa, o que se ouve é ignorado (evita que ouça a própria voz).
const heard = (t) => { $("#heard").textContent = t; $("#heard").hidden = !t; };
// Margem de 0,9 s depois de falar: o fim do áudio ainda pode estar a sair das colunas.
const deafNow = () => state.pending > 0 || state.busy || Date.now() - (state.spokeAt || 0) < 900;

async function startListening() {
  const a = state.current;
  if (!a || state.mode === "text") { addMsg("sys", "Sem ligação ao Azure Speech."); return; }
  const tok = await getToken();
  const cfg = SDK.SpeechConfig.fromAuthorizationToken(tok.token, tok.region);
  // Silêncio que fecha a frase (ms): curto para respostas rápidas, sem cortar pausas naturais.
  cfg.setProperty(SDK.PropertyId.Speech_SegmentationSilenceTimeoutMs, "700");
  const mic = SDK.AudioConfig.fromDefaultMicrophoneInput();
  const chosen = $("#langSel").value;
  let rec;
  if (chosen !== "auto") { cfg.speechRecognitionLanguage = chosen; rec = new SDK.SpeechRecognizer(cfg, mic); }
  else {
    // Deteção contínua: reconhece a língua em cada frase (até 10 línguas).
    cfg.setProperty(SDK.PropertyId.SpeechServiceConnection_LanguageIdMode, "Continuous");
    const auto = SDK.AutoDetectSourceLanguageConfig.fromLanguages(a.languages.slice(0, 10));
    rec = SDK.SpeechRecognizer.FromConfig(cfg, auto, mic);
  }
  rec.recognizing = (_, e) => { if (!deafNow()) heard(e.result.text); };
  rec.recognized = (_, e) => {
    heard("");
    const r = e.result;
    if (r.reason !== SDK.ResultReason.RecognizedSpeech || !r.text.trim() || deafNow()) return;
    if (r.text.replace(/[\s.,!?]/g, "").length < 2) return; // ruído
    const lang = chosen !== "auto" ? chosen : (SDK.AutoDetectSourceLanguageResult.fromResult(r).language || a.languages[0]);
    ask(r.text, lang);
  };
  rec.canceled = (_, e) => {
    if (e.reason === SDK.CancellationReason.Error) { addMsg("sys", "Microfone: " + e.errorDetails); stopListening(); }
  };
  state.recognizer = rec;
  state.handsFree = true;
  refreshState();
  rec.startContinuousRecognitionAsync(() => {}, (err) => { addMsg("sys", "Microfone: " + err); stopListening(); });
}

function stopListening() {
  const rec = state.recognizer;
  state.recognizer = null; state.handsFree = false;
  heard("");
  if (rec) rec.stopContinuousRecognitionAsync(() => rec.close(), () => rec.close());
  if (state.current) refreshState();
}

const toggleMic = () => {
  if (!state.current) return;
  state.lastActivity = Date.now();
  if (state.handsFree) stopListening();
  else { stopSpeaking(); startListening(); }
};
$("#micBtn").onclick = toggleMic;
$("#kMic").onclick = toggleMic;
// Mudar a língua obriga a recomeçar o reconhecimento.
$("#langSel").onchange = () => { if (state.handsFree) { stopListening(); startListening(); } };
// O token do Speech dura 10 min; renova-o no reconhecedor ativo e no avatarSynth.
const _tokenTimer = setInterval(async () => {
  if (!state.recognizer && !state.avatarSynth) return;
  const tok = await getToken(true).catch(() => null);
  if (!tok) return;
  if (state.recognizer) state.recognizer.authorizationToken = tok.token;
  if (state.avatarSynth) state.avatarSynth.authorizationToken = tok.token;
}, 7 * 60_000);

// ---------- perguntar ao modelo ----------
$("#textForm").onsubmit = (e) => {
  e.preventDefault();
  const t = $("#textIn").value.trim();
  if (!t || !state.current) return;
  $("#textIn").value = "";
  stopSpeaking();
  ask(t, $("#langSel").value);
};

async function ask(text, lang) {
  const a = state.current;
  state.lastActivity = Date.now();
  addMsg("user", text, lang !== "auto" ? lang : null);
  state.history.push({ role: "user", content: text });
  const bubble = addMsg("assistant", "");
  bubble.classList.add("typing");
  const gen = state.gen;
  let full = "", spoken = 0, replyLang = lang !== "auto" ? lang : null, tagDone = false;
  state.busy = true; refreshState();
  // Uma pergunta nova cancela a resposta anterior que ainda esteja a chegar.
  state.abort?.abort();
  const ctl = state.abort = new AbortController();

  try {
    const r = await fetch("/api/chat", {
      method: "POST", headers: { "Content-Type": "application/json" }, signal: ctl.signal,
      body: JSON.stringify({ avatarId: a.id, avatar: a.id === "preview" ? a : undefined, messages: state.history, lang,
        session: { id: state.sid, startedAt: state.startedAt, greeting: a.greeting, mode: state.mode, kiosk: !!state.kiosk } }),
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.status);
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      full += dec.decode(value, { stream: true });
      if (!tagDone) {
        const m = full.match(/^\s*\[\[([a-zA-Z]{2,3}-[a-zA-Z]{2,4})\]\]\s*/);
        if (m) { replyLang = replyLang || m[1]; full = full.slice(m[0].length); tagDone = true; }
        else if (full.length > 16 || !full.trimStart().startsWith("[")) tagDone = true;
        else continue;
      }
      replyLang = replyLang || a.languages[0];
      bubble.classList.remove("typing");
      setMsg(bubble, full, replyLang);
      // Fala cada frase assim que fica completa (a primeira pode cortar numa vírgula, para começar mais cedo).
      const rest = full.slice(spoken);
      const cut = lastBoundary(rest, spoken === 0);
      // Depois da primeira frase, junta o resto em blocos maiores (~160 carateres): a entoação
      // fica contínua, em vez de "recomeçar" a cada frase.
      if (cut > 0 && gen === state.gen && (spoken === 0 || cut >= 160)) {
        if (spoken === 0) { state.busy = false; }
        speak(rest.slice(0, cut), replyLang); spoken += cut;
      }
    }
    replyLang = replyLang || a.languages[0];
    state.busy = false;
    if (gen === state.gen && full.slice(spoken).trim()) speak(full.slice(spoken), replyLang);
    bubble.classList.remove("typing");
    setMsg(bubble, full || "(sem resposta)", replyLang);
    state.history.push({ role: "assistant", content: full });
  } catch (e) {
    if (ctl.signal.aborted) {
      // Cancelada por outra pergunta ou por sair da conversa: fica o que já tinha chegado.
      bubble.classList.remove("typing");
      if (full.trim()) setMsg(bubble, full, replyLang); else bubble.remove();
      return;
    }
    state.busy = false;
    bubble.classList.remove("typing");
    setMsg(bubble, "Erro: " + e.message);
  } finally {
    if (state.abort === ctl) state.abort = null;
  }
  refreshState();
}

function lastBoundary(s, first) {
  let idx = -1;
  for (const m of s.matchAll(/[.!?…。！？]+["')\]]?(\s+)/g)) idx = m.index + m[0].length;
  if (idx < 0 && first && s.length > 70) {
    // Ainda sem ponto final: corta na última vírgula depois dos 40 carateres.
    for (const m of s.matchAll(/[,;:，、]\s+/g)) if (m.index > 25) idx = m.index + m[0].length;
  }
  return idx;
}

// ---------- transcrição (formato guião) ----------
// Cada fala mostra quem fala e, se conhecida, a língua.
const speaker = (role, avatarName) => role === "assistant" ? avatarName : role === "user" ? "Visitante" : "";
function lineHtml(role, text, lang, avatarName) {
  const who = speaker(role, avatarName);
  return (who ? `<span class="who">${esc(who)}${lang ? `<i>${esc(LANGS[lang]?.label || lang)}</i>` : ""}</span>` : "") + `<p>${esc(text)}</p>`;
}
function addMsg(role, text, lang) {
  const el = document.createElement("div");
  el.className = "msg " + role;
  setMsg(el, text, lang);
  $("#log").append(el);
  return el;
}
function setMsg(el, text, lang) {
  text = String(text).trim();
  const role = ["assistant", "user"].find((r) => el.classList.contains(r)) || "sys";
  el.innerHTML = lineHtml(role, text, lang, state.current?.name || "Avatar");
  const log = $("#log"); log.scrollTop = log.scrollHeight;
}

// ---------- histórico de conversas ----------
const hist = { list: [], filter: "all", open: null };
const fmtDate = (iso) => new Date(iso).toLocaleString("pt-PT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const fmtDur = (a, b) => {
  const s = Math.max(0, Math.round((new Date(b) - new Date(a)) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
};
const avatarImg = (av) => findLook(av)?.img || "";

async function renderHistory() {
  hist.list = await api("/api/conversations");
  // Filtro por avatar: só os que têm conversas.
  const byAvatar = new Map();
  for (const c of hist.list) byAvatar.set(c.avatar.id, c.avatar);
  if (hist.filter !== "all" && !byAvatar.has(hist.filter)) hist.filter = "all";
  $("#histFilter").innerHTML = `<button class="pill${hist.filter === "all" ? " on" : ""}" data-av="all">Todos</button>` +
    [...byAvatar.values()].map((av) => `<button class="pill${hist.filter === av.id ? " on" : ""}" data-av="${esc(av.id)}"><img src="${avatarImg(av)}" alt="">${esc(av.name)}</button>`).join("");
  const shown = hist.list.filter((c) => hist.filter === "all" || c.avatar.id === hist.filter);
  const questions = shown.reduce((n, c) => n + c.questions, 0);
  $("#histSummary").textContent = hist.list.length
    ? `${shown.length} conversa${shown.length === 1 ? "" : "s"} e ${questions} pergunta${questions === 1 ? "" : "s"}${hist.filter === "all" ? ` com ${byAvatar.size} avatar${byAvatar.size === 1 ? "" : "es"}` : ""}.`
    : "";
  $("#histItems").innerHTML = shown.length ? shown.map((c) => `
    <li><button data-id="${c.id}" class="${hist.open === c.id ? "on" : ""}">
      <img src="${avatarImg(c.avatar)}" alt="">
      <span><span class="who">${esc(c.avatar.name)}</span><span class="first">${esc(c.first || "Sem perguntas")}</span></span>
      <time datetime="${c.startedAt}">${fmtDate(c.startedAt)}</time>
    </button></li>`).join("")
    : `<li class="none">${hist.list.length ? "Este avatar ainda não teve conversas." : "Ainda não há conversas. Quando alguém falar com um avatar, a conversa aparece aqui."}</li>`;
  if (hist.open && shown.some((c) => c.id === hist.open)) openConversation(hist.open);
  else { hist.open = null; $("#histDetail").innerHTML = `<p class="empty">Escolha uma conversa para ver a transcrição completa.</p>`; }
}
$("#histFilter").onclick = (e) => { const b = e.target.closest("[data-av]"); if (b) { hist.filter = b.dataset.av; renderHistory(); } };
$("#histItems").onclick = (e) => { const b = e.target.closest("[data-id]"); if (b) openConversation(b.dataset.id); };

async function openConversation(id) {
  hist.open = id;
  for (const b of document.querySelectorAll("#histItems [data-id]")) b.classList.toggle("on", b.dataset.id === id);
  const c = await api(`/api/conversations/${id}`);
  const langs = [...new Set(c.messages.map((m) => m.lang).filter(Boolean))];
  const n = c.messages.filter((m) => m.role === "user").length;
  $("#histDetail").innerHTML = `
    <div class="hd-head">
      <img src="${avatarImg(c.avatar)}" alt="">
      <div>
        <h2>${esc(c.avatar.name)}</h2>
        <ul class="hd-facts">
          <li>${new Date(c.startedAt).toLocaleString("pt-PT", { dateStyle: "long", timeStyle: "short" })}</li>
          <li>Durou ${fmtDur(c.startedAt, c.endedAt || c.updatedAt)}</li>
          <li>${n} pergunta${n === 1 ? "" : "s"}</li>
          ${langs.length ? `<li>${esc(langList(langs))}</li>` : ""}
          ${c.kiosk ? "<li>Modo quiosque</li>" : ""}
        </ul>
      </div>
      <div class="acts"><button class="danger" id="delConv">Apagar conversa</button></div>
    </div>
    <div class="script">${c.messages.map((m) => `<div class="msg ${m.role}">${lineHtml(m.role, m.content, m.lang, c.avatar.name)}</div>`).join("")}</div>`;
  $("#delConv").onclick = async () => {
    const btn = $("#delConv");
    if (btn.dataset.confirm !== "1") {
      btn.dataset.confirm = "1";
      btn.textContent = "Confirmar apagar";
      setTimeout(() => { if (btn.dataset.confirm) { btn.dataset.confirm = ""; btn.textContent = "Apagar conversa"; } }, 4000);
      return;
    }
    await api(`/api/conversations/${id}`, { method: "DELETE" });
    hist.open = null;
    renderHistory();
  };
}

// Fecha a sessão de vídeo ao sair da página (as sessões contam para o limite simultâneo).
addEventListener("pagehide", endTalk);

// ---------- arranque ----------
(async () => {
  try {
    const c = await api("/api/config");
    state.publicMode = !!c.publicMode;
    state.publicEditor = !!c.publicEditor;
    state.adminMode = !!c.isAdmin;
    if (state.publicMode) {
      const authLink = $("#authLink");
      authLink.hidden = state.publicEditor && !state.adminMode;
      authLink.href = state.adminMode ? "/.auth/logout?post_logout_redirect_uri=/" : "/.auth/login/aad?post_login_redirect_uri=/";
      authLink.textContent = state.adminMode ? "Sair" : "Entrar";
      authLink.title = state.adminMode ? "Terminar sessão de administração" : "Entrar para administrar avatares";
      if (!state.adminMode) {
        if (!state.publicEditor) document.querySelector('.tabs [data-nav="mine"]').hidden = true;
        document.querySelector('.tabs [data-nav="history"]').hidden = true;
      }
    }
    if (!c.hasModel) setStatus("Falta configurar o modelo no .env", true);
    else if (!c.hasSpeech) setStatus("Falta configurar o Azure Speech no .env", true);
  } catch { setStatus("Servidor indisponível", true); }
  const kioskId = new URLSearchParams(location.search).get("quiosque");
  if (kioskId && (await openKiosk(kioskId))) return;
  show("catalog");
})();

$("#docUrl").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("#docUrlBtn").click(); } });

// ---------- integrações ----------
const INTEGRATION_FIELDS = {
  servicenow: [
    { name: "instanceUrl",  label: "URL da instância",  placeholder: "https://empresa.service-now.com", type: "url" },
    { name: "clientId",    label: "Username / Client ID",  placeholder: "admin",                type: "text" },
    { name: "clientSecret",label: "Password / Client Secret", placeholder: "Password ou OAuth Secret", type: "password" },
  ],
  salesforce: [
    { name: "instanceUrl",  label: "URL da instância",  placeholder: "https://empresa.my.salesforce.com", type: "url" },
    { name: "clientId",    label: "Client ID",          placeholder: "Connected App Client ID",          type: "text" },
    { name: "clientSecret",label: "Client Secret",      placeholder: "Connected App Client Secret",      type: "password" },
  ],
  zendesk: [
    { name: "subdomain",   label: "Subdomínio",         placeholder: "empresa (de empresa.zendesk.com)",  type: "text" },
    { name: "email",       label: "Email do agente",    placeholder: "agente@empresa.com",               type: "email" },
    { name: "apiToken",    label: "API Token",           placeholder: "Token gerado em Admin > API",      type: "password" },
  ],
  hubspot: [
    { name: "accessToken", label: "Access Token",       placeholder: "pat-eu1-…",                        type: "password" },
  ],
  slack: [
    { name: "botToken",    label: "Bot Token",           placeholder: "xoxb-…",                          type: "password" },
    { name: "channelId",   label: "Channel ID",          placeholder: "C0123456789",                     type: "text" },
  ],
  rest: [
    { name: "endpointUrl", label: "URL do endpoint",    placeholder: "https://api.empresa.com/v1/…",    type: "url" },
    { name: "apiKey",      label: "API Key",             placeholder: "Chave de autorização",            type: "password" },
    { name: "method",      label: "Método HTTP",         type: "select", options: ["POST","GET","PUT","PATCH"] },
  ],
};

function renderIntegrationFields(service, values = {}) {
  const container = $("#integrationFields");
  const defs = INTEGRATION_FIELDS[service];
  if (!defs) { container.innerHTML = ""; return; }
  container.innerHTML = defs.map((f) => {
    if (f.type === "select") {
      const opts = f.options.map((o) => `<option${values[f.name] === o ? " selected" : ""}>${o}</option>`).join("");
      return `<label>${esc(f.label)}<select name="int_${f.name}">${opts}</select></label>`;
    }
    return `<label>${esc(f.label)}<input type="${f.type}" name="int_${f.name}" placeholder="${esc(f.placeholder || "")}" value="${esc(values[f.name] || "")}"></label>`;
  }).join("");
}

$("#integrationSel").onchange = () => renderIntegrationFields($("#integrationSel").value);

function getIntegrationFromForm() {
  const service = $("#integrationSel").value;
  if (!service) return null;
  const defs = INTEGRATION_FIELDS[service];
  if (!defs) return null;
  const f = $("#editForm").elements;
  const obj = { service };
  for (const d of defs) obj[d.name] = (f[`int_${d.name}`]?.value || "").trim();
  return obj;
}

function loadIntegrationToForm(integration) {
  const sel = $("#integrationSel");
  sel.value = integration?.service || "";
  renderIntegrationFields(sel.value, integration || {});
}
