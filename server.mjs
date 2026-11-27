// Estúdio de Avatares — servidor local (Node 20+, sem dependências).
import http from "node:http";
import fs from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, "public");

// --- .env ---------------------------------------------------------------
const envFile = path.join(ROOT, ".env");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) {
      const val = m[2].replace(/^["']|["']$/g, "");
      if (val) process.env[m[1]] = val;
    }
  }
}
const env = (k, d = "") => process.env[k] || d;
const PORT = Number(env("PORT", "3100"));
const DATA_DIR = path.resolve(env("AVATAR_DATA_DIR", path.join(ROOT, "data")));
const DATA = path.join(DATA_DIR, "avatars.json");
const OPENAI_BASE = env("AZURE_OPENAI_ENDPOINT").split("/responses")[0].replace(/\/+$/, "") + "/";
const DEPLOYMENT = env("AZURE_OPENAI_DEPLOYMENT", "gpt-5.1");
const SPEECH_KEY = env("SPEECH_KEY", env("AZURE_OPENAI_API_KEY"));
const SPEECH_REGION = env("SPEECH_REGION");
const PUBLIC_GUEST_MODE = env("PUBLIC_GUEST_MODE").toLowerCase() === "true";
const PUBLIC_AVATAR_EDITOR = env("PUBLIC_AVATAR_EDITOR").toLowerCase() === "true";
const PUBLIC_CHAT_LIMIT = 20;
const PUBLIC_CHAT_WINDOW_MS = 60_000;
const publicChatRequests = [];

function allowPublicChat() {
  const cutoff = Date.now() - PUBLIC_CHAT_WINDOW_MS;
  while (publicChatRequests.length && publicChatRequests[0] < cutoff) publicChatRequests.shift();
  if (publicChatRequests.length >= PUBLIC_CHAT_LIMIT) return false;
  publicChatRequests.push(Date.now());
  return true;
}
function isAppAuthenticated(req) {
  const encoded = req.headers["x-ms-client-principal"];
  if (!encoded) return false;
  try {
    const principal = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
    return !!principal.auth_typ && Array.isArray(principal.claims) && principal.claims.length > 0;
  } catch { return false; }
}

// --- Avatares ------------------------------------------------------------
const SEED = [
  {
    id: "sofia", name: "Sofia", role: "Rececionista virtual",
    character: "celine", style: "", gender: "female",
    languages: ["pt-PT", "en-US", "es-ES", "fr-FR"],
    greeting: "Olá! Sou a Sofia. Em que posso ajudar?",
    instructions: "Recebes visitantes com simpatia, explicas o que existe e encaminhas as pessoas. Tom caloroso e profissional.",
    knowledge: "",
  },
  {
    id: "tiago", name: "Tiago", role: "Consultor de inovação",
    character: "rowan", style: "", gender: "male",
    languages: ["pt-PT", "en-US", "de-DE", "it-IT"],
    greeting: "Olá, sou o Tiago. Quer falar sobre inovação e inteligência artificial?",
    instructions: "És um consultor de inovação experiente. Explicas tendências de IA, casos de uso e próximos passos de forma concreta, sem jargão.",
    knowledge: "",
  },
  {
    id: "marta", name: "Marta", role: "Guia turística de Lisboa",
    character: "nia", style: "", gender: "female",
    languages: ["pt-PT", "en-US", "es-ES", "zh-CN"],
    greeting: "Bem-vindo a Lisboa! Sou a Marta. O que gostaria de descobrir?",
    instructions: "És uma guia de Lisboa apaixonada pela cidade. Sugeres bairros, miradouros, comida e história, adaptando ao interesse do visitante.",
    knowledge: "",
  },
];

let avatarLock = Promise.resolve();
async function loadAvatars() {
  try { return JSON.parse(await fs.readFile(DATA, "utf8")); }
  catch { await saveAvatars(SEED); return structuredClone(SEED); }
}
async function saveAvatars(list) {
  const write = avatarLock.then(async () => {
    await fs.mkdir(path.dirname(DATA), { recursive: true });
    await fs.writeFile(DATA, JSON.stringify(list, null, 2), "utf8");
  });
  avatarLock = write.catch(() => {});
  return write;
}
const str = (v, max) => String(v ?? "").slice(0, max).trim();
function cleanAvatar(a, id) {
  const langs = Array.isArray(a.languages) ? a.languages.map((l) => str(l, 10)).filter(Boolean).slice(0, 10) : [];
  return {
    id,
    name: str(a.name, 60) || "Sem nome",
    role: str(a.role, 120),
    character: str(a.character, 60) || "celine",
    style: str(a.style, 60),
    kind: a.kind === "photo" ? "photo" : "full",
    model: a.kind === "photo" ? (a.model === "vasa-2" ? "vasa-2" : "vasa-1") : undefined,
    gender: a.gender === "male" ? "male" : "female",
    voice: /^[a-z]{2,20}$/.test(a.voice || "") ? a.voice : "",
    languages: langs.length ? langs : ["pt-PT"],
    greeting: str(a.greeting, 500),
    instructions: str(a.instructions, 4000),
    knowledge: str(a.knowledge, 30000),
    docs: Array.isArray(a.docs) ? a.docs : [],
    integration: cleanIntegration(a.integration),
  };
}
function cleanIntegration(i) {
  if (!i || !i.service) return null;
  const allowed = ["servicenow", "salesforce", "zendesk", "hubspot", "slack", "rest"];
  if (!allowed.includes(i.service)) return null;
  const s = (v, max) => str(v, max);
  const base = { service: i.service };
  if (i.service === "servicenow" || i.service === "salesforce")
    return { ...base, instanceUrl: s(i.instanceUrl, 200), clientId: s(i.clientId, 200), clientSecret: s(i.clientSecret, 200) };
  if (i.service === "zendesk")
    return { ...base, subdomain: s(i.subdomain, 100), email: s(i.email, 200), apiToken: s(i.apiToken, 200) };
  if (i.service === "hubspot")
    return { ...base, accessToken: s(i.accessToken, 200) };
  if (i.service === "slack")
    return { ...base, botToken: s(i.botToken, 200), channelId: s(i.channelId, 100) };
  if (i.service === "rest")
    return { ...base, endpointUrl: s(i.endpointUrl, 500), apiKey: s(i.apiKey, 200), method: ["GET","POST","PUT","PATCH"].includes(i.method) ? i.method : "POST" };
  return null;
}
const PRIVATE_INTEGRATION_FIELDS = ["clientId", "clientSecret", "apiToken", "accessToken", "botToken", "apiKey"];
function publicAvatar(avatar, admin = false) {
  if (PUBLIC_GUEST_MODE && !admin && !PUBLIC_AVATAR_EDITOR) {
    return {
      id: avatar.id, name: avatar.name, role: avatar.role,
      character: avatar.character, style: avatar.style, kind: avatar.kind,
      model: avatar.model, gender: avatar.gender, voice: avatar.voice,
      languages: avatar.languages, greeting: avatar.greeting,
    };
  }
  if (!avatar.integration) return avatar;
  const integration = { ...avatar.integration };
  for (const field of PRIVATE_INTEGRATION_FIELDS) delete integration[field];
  return { ...avatar, integration };
}
function preserveIntegrationSecrets(next, previous) {
  if (!next || next.service !== previous?.service) return next;
  const integration = { ...next };
  for (const field of PRIVATE_INTEGRATION_FIELDS) {
    if (!integration[field] && previous[field]) integration[field] = previous[field];
  }
  return integration;
}

// --- Histórico de conversas ----------------------------------------------
const CONVOS = path.join(DATA_DIR, "conversations");
const convFile = (sid) => path.join(CONVOS, sid + ".json");
const validSid = (s) => /^[\w-]{8,64}$/.test(String(s || ""));

async function readConv(sid) {
  try { return JSON.parse(await fs.readFile(convFile(sid), "utf8")); } catch { return null; }
}
async function writeConv(c) {
  await fs.mkdir(CONVOS, { recursive: true });
  await fs.writeFile(convFile(c.id), JSON.stringify(c, null, 1), "utf8");
}
async function logTurn(sid, avatar, meta, entries) {
  if (!validSid(sid)) return;
  const now = new Date().toISOString();
  const c = (await readConv(sid)) || {
    id: sid, startedAt: meta.startedAt || now, endedAt: null,
    avatar: { id: avatar.id, name: avatar.name, role: avatar.role, character: avatar.character, style: avatar.style, kind: avatar.kind },
    mode: meta.mode || "", kiosk: !!meta.kiosk, messages: [],
  };
  if (!c.messages.length && meta.greeting) c.messages.push({ role: "assistant", content: meta.greeting, at: c.startedAt });
  for (const e of entries) c.messages.push({ ...e, at: now });
  c.updatedAt = now;
  await writeConv(c);
}
function summary(c) {
  const user = c.messages.filter((m) => m.role === "user");
  const langs = [...new Set(c.messages.map((m) => m.lang).filter(Boolean))];
  return {
    id: c.id, avatar: c.avatar, startedAt: c.startedAt, endedAt: c.endedAt || c.updatedAt,
    questions: user.length, langs, kiosk: c.kiosk, mode: c.mode,
    first: user[0]?.content?.slice(0, 140) || "",
  };
}

// --- Documentos de conhecimento -----------------------------------------
const DOCS = path.join(DATA_DIR, "docs");
function docFile(avatarId, docId) {
  const p = path.normalize(path.join(DOCS, avatarId, docId + ".txt"));
  if (!p.startsWith(DOCS)) throw new Error("Caminho inválido");
  return p;
}
const MAX_DOC = 400_000;
const FULL_CONTEXT = 60_000;
const SMALL_DOC = 8_000;

function htmlToText(html) {
  return html
    .replace(/<(script|style|noscript|svg|nav|footer|header)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
}
function safeUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new Error("Endereço inválido"); }
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("O endereço tem de começar por http:// ou https://");
  const h = u.hostname.toLowerCase();
  if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|\[::1\])/.test(h))
    throw new Error("Endereço privado não permitido");
  return u.href;
}
async function fetchPage(rawUrl) {
  const url = safeUrl(rawUrl);
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (EstudioDeAvatares)" }, redirect: "follow" });
  if (!r.ok) throw new Error(`A página respondeu com erro ${r.status}`);
  const html = await r.text();
  const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] || url).trim().slice(0, 120);
  return { name: title, text: htmlToText(html) };
}
function chunksOf(text, size = 900) {
  const parts = text.split(/\n{2,}/), out = [];
  let cur = "";
  for (const p of parts) {
    if ((cur + "\n\n" + p).length > size && cur) { out.push(cur); cur = ""; }
    cur = cur ? cur + "\n\n" + p : p;
    while (cur.length > size * 1.5) { out.push(cur.slice(0, size)); cur = cur.slice(size); }
  }
  if (cur.trim()) out.push(cur);
  return out;
}
const words = (s) => (s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").match(/[a-z0-9]{3,}/g) || []).map((w) => w.slice(0, 6));
function topChunks(docs, query, k = 8) {
  const q = new Set(words(query));
  const all = docs.flatMap((d) => chunksOf(d.text).map((c) => ({ name: d.name, c })));
  const df = new Map();
  for (const x of all) for (const w of new Set(words(x.c))) df.set(w, (df.get(w) || 0) + 1);
  const scored = all.map((x) => {
    const ws = words(x.c); let s = 0;
    for (const w of ws) if (q.has(w)) s += Math.log(1 + all.length / (df.get(w) || 1));
    return { ...x, s: s / Math.sqrt(ws.length + 20) };
  });
  return scored.sort((a, b) => b.s - a.s).slice(0, k).filter((x) => x.s > 0);
}
async function knowledgeFor(avatar, history) {
  const docs = [];
  if (avatar.knowledge) docs.push({ name: "Notas", text: avatar.knowledge });
  for (const d of avatar.docs || []) {
    try { docs.push({ name: d.name, text: await fs.readFile(docFile(avatar.id, d.id), "utf8") }); } catch {}
  }
  const total = docs.reduce((n, d) => n + d.text.length, 0);
  if (!total) return "";
  const whole = (d) => `### ${d.name}\n${d.text}`;
  if (total <= FULL_CONTEXT) return docs.map(whole).join("\n\n");
  const small = docs.filter((d) => d.text.length <= SMALL_DOC);
  const large = docs.filter((d) => d.text.length > SMALL_DOC);
  const query = history.filter((m) => m.role === "user").slice(-2).map((m) => m.content).join(" ");
  const hits = topChunks(large, query);
  return [...small.map(whole), ...hits.map((h) => `### ${h.name} (excerto)\n${h.c}`)].join("\n\n");
}

// --- Integrações ---------------------------------------------------------

// ServiceNow: Basic auth (username:password) ou OAuth client_credentials
async function snowRequest(ig, method, urlPath, body) {
  const base = ig.instanceUrl.replace(/\/+$/, "");
  const clientId = ig.clientId || env("SERVICENOW_CLIENT_ID");
  const clientSecret = ig.clientSecret || env("SERVICENOW_CLIENT_SECRET");
  if (!clientId || !clientSecret) throw new Error("Falta configurar as credenciais do ServiceNow");
  let auth;
  if (clientId && clientSecret) {
    // Tenta OAuth; se falhar cai para Basic
    try {
      const tok = await fetch(`${base}/oauth_token.do`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret }),
      });
      if (tok.ok) { const { access_token } = await tok.json(); auth = `Bearer ${access_token}`; }
    } catch {}
    if (!auth) auth = "Basic " + Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  }
  const opts = { method, headers: { Authorization: auth, "Content-Type": "application/json", Accept: "application/json" } };
  if (body) opts.body = JSON.stringify(body);
  const r = await fetch(`${base}${urlPath}`, opts);
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = { raw: text }; }
  if (!r.ok) throw new Error(`ServiceNow ${r.status}: ${json?.error?.message || text.slice(0, 200)}`);
  return json;
}

// Salesforce: OAuth2 client_credentials (Connected App)
async function sfRequest(ig, method, urlPath, body) {
  const base = ig.instanceUrl.replace(/\/+$/, "");
  const tok = await fetch(`${base}/services/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: ig.clientId, client_secret: ig.clientSecret }),
  });
  if (!tok.ok) throw new Error(`Salesforce OAuth falhou (${tok.status})`);
  const { access_token, instance_url } = await tok.json();
  const apiBase = instance_url || base;
  const opts = { method, headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" } };
  if (body) opts.body = JSON.stringify(body);
  const r = await fetch(`${apiBase}${urlPath}`, opts);
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = { raw: text }; }
  if (!r.ok) throw new Error(`Salesforce ${r.status}: ${JSON.stringify(json).slice(0, 200)}`);
  return json;
}

// Zendesk: Basic auth (email/token)
async function zdRequest(ig, method, urlPath, body) {
  const base = `https://${ig.subdomain}.zendesk.com`;
  const auth = "Basic " + Buffer.from(`${ig.email}/token:${ig.apiToken}`).toString("base64");
  const opts = { method, headers: { Authorization: auth, "Content-Type": "application/json" } };
  if (body) opts.body = JSON.stringify(body);
  const r = await fetch(`${base}${urlPath}`, opts);
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = { raw: text }; }
  if (!r.ok) throw new Error(`Zendesk ${r.status}: ${JSON.stringify(json).slice(0, 200)}`);
  return json;
}

// HubSpot: Bearer token
async function hsRequest(ig, method, urlPath, body) {
  const opts = { method, headers: { Authorization: `Bearer ${ig.accessToken}`, "Content-Type": "application/json" } };
  if (body) opts.body = JSON.stringify(body);
  const r = await fetch(`https://api.hubapi.com${urlPath}`, opts);
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = { raw: text }; }
  if (!r.ok) throw new Error(`HubSpot ${r.status}: ${JSON.stringify(json).slice(0, 200)}`);
  return json;
}

// Slack: Bot token
async function slackRequest(ig, method, urlPath, body) {
  const opts = { method, headers: { Authorization: `Bearer ${ig.botToken}`, "Content-Type": "application/json" } };
  if (body) opts.body = JSON.stringify(body);
  const r = await fetch(`https://slack.com/api${urlPath}`, opts);
  const json = await r.json();
  if (!json.ok) throw new Error(`Slack: ${json.error}`);
  return json;
}

// REST genérica (OutSystems, etc.)
async function restRequest(ig, method, urlPath, body) {
  const headers = { "Content-Type": "application/json" };
  if (ig.apiKey) headers["Authorization"] = `Bearer ${ig.apiKey}`;
  const opts = { method: method || ig.method || "POST", headers };
  if (body) opts.body = JSON.stringify(body);
  const url = urlPath ? ig.endpointUrl.replace(/\/+$/, "") + urlPath : ig.endpointUrl;
  const r = await fetch(url, opts);
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = { raw: text }; }
  if (!r.ok) throw new Error(`REST ${r.status}: ${text.slice(0, 200)}`);
  return json;
}

async function runIntegrationAction(ig, action) {
  const svc = ig.service;

  // --- ServiceNow ---
  if (svc === "servicenow") {
    if (action.op === "create_incident") {
      const res = await snowRequest(ig, "POST", "/api/now/table/incident", {
        short_description: action.short_description || "Incidente criado pelo avatar",
        description: action.description || "",
        priority: action.priority ?? 3, urgency: action.urgency ?? 3, impact: action.impact ?? 3,
        caller_id: action.caller_email || "", assignment_group: action.group || "",
        location: action.location || "", category: action.category || "", comments: action.comments || "",
      });
      const rec = res.result;
      return { ok: true, number: rec.number, sys_id: rec.sys_id, state: rec.state,
        url: `${ig.instanceUrl.replace(/\/+$/, "")}/nav_to.do?uri=incident.do?sys_id=${rec.sys_id}` };
    }
    if (action.op === "update_incident") {
      const res = await snowRequest(ig, "PATCH", `/api/now/table/incident/${action.sys_id || action.number}`, {
        ...(action.short_description && { short_description: action.short_description }),
        ...(action.description && { description: action.description }),
        ...(action.priority && { priority: action.priority }),
        ...(action.state !== undefined && { state: action.state }),
        ...(action.comments && { comments: action.comments }),
        ...(action.work_notes && { work_notes: action.work_notes }),
      });
      const rec = res.result;
      return { ok: true, number: rec.number, sys_id: rec.sys_id, state: rec.state };
    }
    if (action.op === "get_incident") {
      const q = action.number ? `number=${action.number}` : `sys_id=${action.sys_id}`;
      const res = await snowRequest(ig, "GET",
        `/api/now/table/incident?sysparm_query=${q}&sysparm_limit=1&sysparm_fields=number,sys_id,short_description,state,priority,assigned_to,caller_id`, null);
      const rec = res.result?.[0];
      if (!rec) throw new Error("Incidente não encontrado");
      return { ok: true, ...rec };
    }
    if (action.op === "list_incidents") {
      const q = action.query || "active=true";
      const res = await snowRequest(ig, "GET",
        `/api/now/table/incident?sysparm_query=${encodeURIComponent(q)}&sysparm_limit=${action.limit || 10}&sysparm_fields=number,short_description,state,priority,assigned_to`, null);
      return { ok: true, incidents: res.result };
    }
  }

  // --- Salesforce ---
  if (svc === "salesforce") {
    const api = "/services/data/v59.0";
    if (action.op === "create_case") {
      const res = await sfRequest(ig, "POST", `${api}/sobjects/Case`, {
        Subject: action.subject || "Caso criado pelo avatar",
        Description: action.description || "",
        Priority: action.priority || "Medium",
        Status: action.status || "New",
        Origin: action.origin || "Web",
        ...(action.account_id && { AccountId: action.account_id }),
        ...(action.contact_id && { ContactId: action.contact_id }),
      });
      return { ok: true, id: res.id, success: res.success };
    }
    if (action.op === "update_case") {
      await sfRequest(ig, "PATCH", `${api}/sobjects/Case/${action.id}`, {
        ...(action.subject && { Subject: action.subject }),
        ...(action.description && { Description: action.description }),
        ...(action.status && { Status: action.status }),
        ...(action.priority && { Priority: action.priority }),
        ...(action.comments && { Comments: action.comments }),
      });
      return { ok: true, id: action.id };
    }
    if (action.op === "get_case") {
      const res = await sfRequest(ig, "GET", `${api}/sobjects/Case/${action.id}`, null);
      return { ok: true, ...res };
    }
    if (action.op === "query") {
      const res = await sfRequest(ig, "GET", `${api}/query?q=${encodeURIComponent(action.soql)}`, null);
      return { ok: true, records: res.records, totalSize: res.totalSize };
    }
    if (action.op === "create_lead") {
      const res = await sfRequest(ig, "POST", `${api}/sobjects/Lead`, {
        FirstName: action.first_name || "", LastName: action.last_name || "Desconhecido",
        Company: action.company || "Desconhecida", Email: action.email || "",
        Phone: action.phone || "", Description: action.description || "",
      });
      return { ok: true, id: res.id };
    }
  }

  // --- Zendesk ---
  if (svc === "zendesk") {
    if (action.op === "create_ticket") {
      const res = await zdRequest(ig, "POST", "/api/v2/tickets.json", {
        ticket: {
          subject: action.subject || "Ticket criado pelo avatar",
          comment: { body: action.description || "" },
          priority: action.priority || "normal",
          type: action.type || "incident",
          ...(action.requester_email && { requester: { email: action.requester_email } }),
          ...(action.tags && { tags: action.tags }),
        },
      });
      const t = res.ticket;
      return { ok: true, id: t.id, url: t.url };
    }
    if (action.op === "update_ticket") {
      const res = await zdRequest(ig, "PUT", `/api/v2/tickets/${action.id}.json`, {
        ticket: {
          ...(action.subject && { subject: action.subject }),
          ...(action.status && { status: action.status }),
          ...(action.priority && { priority: action.priority }),
          ...(action.comment && { comment: { body: action.comment } }),
        },
      });
      return { ok: true, id: res.ticket.id, status: res.ticket.status };
    }
    if (action.op === "get_ticket") {
      const res = await zdRequest(ig, "GET", `/api/v2/tickets/${action.id}.json`, null);
      return { ok: true, ...res.ticket };
    }
  }

  // --- HubSpot ---
  if (svc === "hubspot") {
    if (action.op === "create_contact") {
      const res = await hsRequest(ig, "POST", "/crm/v3/objects/contacts", {
        properties: {
          email: action.email || "", firstname: action.first_name || "",
          lastname: action.last_name || "", phone: action.phone || "",
          company: action.company || "", jobtitle: action.job_title || "",
        },
      });
      return { ok: true, id: res.id };
    }
    if (action.op === "create_deal") {
      const res = await hsRequest(ig, "POST", "/crm/v3/objects/deals", {
        properties: {
          dealname: action.name || "Negócio criado pelo avatar",
          amount: action.amount || "", dealstage: action.stage || "appointmentscheduled",
          pipeline: action.pipeline || "default", closedate: action.close_date || "",
        },
      });
      return { ok: true, id: res.id };
    }
    if (action.op === "create_ticket") {
      const res = await hsRequest(ig, "POST", "/crm/v3/objects/tickets", {
        properties: {
          subject: action.subject || "Ticket criado pelo avatar",
          content: action.description || "",
          hs_ticket_priority: action.priority || "MEDIUM",
          hs_pipeline_stage: action.stage || "1",
        },
      });
      return { ok: true, id: res.id };
    }
    if (action.op === "search_contacts") {
      const res = await hsRequest(ig, "POST", "/crm/v3/objects/contacts/search", {
        filterGroups: [{ filters: [{ propertyName: "email", operator: "EQ", value: action.email }] }],
        properties: ["email", "firstname", "lastname", "phone", "company"],
      });
      return { ok: true, results: res.results };
    }
  }

  // --- Slack ---
  if (svc === "slack") {
    if (action.op === "send_message") {
      const res = await slackRequest(ig, "POST", "/chat.postMessage", {
        channel: action.channel || ig.channelId,
        text: action.text || "",
        ...(action.blocks && { blocks: action.blocks }),
      });
      return { ok: true, ts: res.ts, channel: res.channel };
    }
    if (action.op === "create_channel") {
      const res = await slackRequest(ig, "POST", "/conversations.create", { name: action.name, is_private: action.private || false });
      return { ok: true, id: res.channel.id, name: res.channel.name };
    }
    if (action.op === "list_channels") {
      const res = await slackRequest(ig, "GET", "/conversations.list?limit=20", null);
      return { ok: true, channels: res.channels.map((c) => ({ id: c.id, name: c.name })) };
    }
  }

  // --- REST genérica (OutSystems, etc.) ---
  if (svc === "rest") {
    const res = await restRequest(ig, action.method, action.path || "", action.body || null);
    return { ok: true, ...res };
  }

  throw new Error(`Serviço não suportado: ${svc}`);
}

// --- Tools para o modelo (function calling nativo OpenAI) ----------------
function integrationTools(ig) {
  if (!ig?.service) return [];
  const svc = ig.service;

  if (svc === "servicenow") return [
    { type: "function", function: { name: "servicenow_create_incident", description: "Cria um incidente no ServiceNow.",
      parameters: { type: "object", required: ["short_description"], properties: {
        short_description: { type: "string" }, description: { type: "string" },
        priority: { type: "integer", enum: [1,2,3,4], description: "1=crítico 2=alto 3=médio 4=baixo" },
        caller_email: { type: "string" }, location: { type: "string" },
        group: { type: "string" }, comments: { type: "string" },
      }},
    }},
    { type: "function", function: { name: "servicenow_update_incident", description: "Atualiza um incidente no ServiceNow.",
      parameters: { type: "object", required: [], properties: {
        number: { type: "string" }, sys_id: { type: "string" },
        short_description: { type: "string" }, description: { type: "string" },
        priority: { type: "integer", enum: [1,2,3,4] },
        state: { type: "integer", description: "1=novo 2=em curso 6=resolvido 7=fechado" },
        comments: { type: "string" }, work_notes: { type: "string" },
      }},
    }},
    { type: "function", function: { name: "servicenow_get_incident", description: "Consulta um incidente no ServiceNow.",
      parameters: { type: "object", required: [], properties: {
        number: { type: "string" }, sys_id: { type: "string" },
      }},
    }},
    { type: "function", function: { name: "servicenow_list_incidents", description: "Lista incidentes no ServiceNow.",
      parameters: { type: "object", required: [], properties: {
        query: { type: "string", description: "Filtro SNOW, ex: active=true^priority=2" },
        limit: { type: "integer" },
      }},
    }},
  ];

  if (svc === "salesforce") return [
    { type: "function", function: { name: "salesforce_create_case", description: "Cria um caso no Salesforce.",
      parameters: { type: "object", required: ["subject"], properties: {
        subject: { type: "string" }, description: { type: "string" },
        priority: { type: "string", enum: ["Low","Medium","High"] },
        status: { type: "string" }, origin: { type: "string" },
        account_id: { type: "string" }, contact_id: { type: "string" },
      }},
    }},
    { type: "function", function: { name: "salesforce_update_case", description: "Atualiza um caso no Salesforce.",
      parameters: { type: "object", required: ["id"], properties: {
        id: { type: "string" }, subject: { type: "string" }, description: { type: "string" },
        status: { type: "string" }, priority: { type: "string" }, comments: { type: "string" },
      }},
    }},
    { type: "function", function: { name: "salesforce_query", description: "Executa uma query SOQL no Salesforce.",
      parameters: { type: "object", required: ["soql"], properties: { soql: { type: "string" } }},
    }},
    { type: "function", function: { name: "salesforce_create_lead", description: "Cria um lead no Salesforce.",
      parameters: { type: "object", required: ["last_name", "company"], properties: {
        first_name: { type: "string" }, last_name: { type: "string" },
        company: { type: "string" }, email: { type: "string" },
        phone: { type: "string" }, description: { type: "string" },
      }},
    }},
  ];

  if (svc === "zendesk") return [
    { type: "function", function: { name: "zendesk_create_ticket", description: "Cria um ticket no Zendesk.",
      parameters: { type: "object", required: ["subject"], properties: {
        subject: { type: "string" }, description: { type: "string" },
        priority: { type: "string", enum: ["low","normal","high","urgent"] },
        type: { type: "string", enum: ["problem","incident","question","task"] },
        requester_email: { type: "string" }, tags: { type: "array", items: { type: "string" } },
      }},
    }},
    { type: "function", function: { name: "zendesk_update_ticket", description: "Atualiza um ticket no Zendesk.",
      parameters: { type: "object", required: ["id"], properties: {
        id: { type: "integer" }, subject: { type: "string" },
        status: { type: "string", enum: ["open","pending","hold","solved","closed"] },
        priority: { type: "string" }, comment: { type: "string" },
      }},
    }},
    { type: "function", function: { name: "zendesk_get_ticket", description: "Consulta um ticket no Zendesk.",
      parameters: { type: "object", required: ["id"], properties: { id: { type: "integer" } }},
    }},
  ];

  if (svc === "hubspot") return [
    { type: "function", function: { name: "hubspot_create_contact", description: "Cria um contacto no HubSpot.",
      parameters: { type: "object", required: [], properties: {
        email: { type: "string" }, first_name: { type: "string" }, last_name: { type: "string" },
        phone: { type: "string" }, company: { type: "string" }, job_title: { type: "string" },
      }},
    }},
    { type: "function", function: { name: "hubspot_create_deal", description: "Cria um negócio no HubSpot.",
      parameters: { type: "object", required: ["name"], properties: {
        name: { type: "string" }, amount: { type: "string" },
        stage: { type: "string" }, pipeline: { type: "string" }, close_date: { type: "string" },
      }},
    }},
    { type: "function", function: { name: "hubspot_create_ticket", description: "Cria um ticket de suporte no HubSpot.",
      parameters: { type: "object", required: ["subject"], properties: {
        subject: { type: "string" }, description: { type: "string" },
        priority: { type: "string", enum: ["LOW","MEDIUM","HIGH"] }, stage: { type: "string" },
      }},
    }},
    { type: "function", function: { name: "hubspot_search_contacts", description: "Pesquisa contactos no HubSpot por email.",
      parameters: { type: "object", required: ["email"], properties: { email: { type: "string" } }},
    }},
  ];

  if (svc === "slack") return [
    { type: "function", function: { name: "slack_send_message", description: "Envia uma mensagem num canal Slack.",
      parameters: { type: "object", required: ["text"], properties: {
        text: { type: "string" }, channel: { type: "string", description: "ID do canal; usa o canal configurado se omitido" },
      }},
    }},
    { type: "function", function: { name: "slack_list_channels", description: "Lista os canais Slack disponíveis.",
      parameters: { type: "object", required: [], properties: {} },
    }},
  ];

  if (svc === "rest") return [
    { type: "function", function: { name: "rest_call", description: "Chama a API REST configurada (OutSystems ou outra).",
      parameters: { type: "object", required: [], properties: {
        path: { type: "string", description: "Caminho a acrescentar ao endpoint base, ex: /api/v1/records" },
        method: { type: "string", enum: ["GET","POST","PUT","PATCH","DELETE"] },
        body: { type: "object", description: "Corpo do pedido (para POST/PUT/PATCH)" },
      }},
    }},
  ];

  return [];
}

function toolToAction(name, args) {
  const map = {
    servicenow_create_incident: "create_incident", servicenow_update_incident: "update_incident",
    servicenow_get_incident: "get_incident",       servicenow_list_incidents: "list_incidents",
    salesforce_create_case: "create_case",         salesforce_update_case: "update_case",
    salesforce_query: "query",                     salesforce_create_lead: "create_lead",
    zendesk_create_ticket: "create_ticket",        zendesk_update_ticket: "update_ticket",
    zendesk_get_ticket: "get_ticket",
    hubspot_create_contact: "create_contact",      hubspot_create_deal: "create_deal",
    hubspot_create_ticket: "create_ticket",        hubspot_search_contacts: "search_contacts",
    slack_send_message: "send_message",            slack_list_channels: "list_channels",
    rest_call: "call",
  };
  const op = map[name];
  return op ? { op, ...args } : null;
}

function integrationPrompt(ig) {
  if (!ig?.service) return "";
  const labels = {
    servicenow: "ServiceNow — criar/atualizar/consultar incidentes",
    salesforce:  "Salesforce — criar casos, leads e queries SOQL",
    zendesk:     "Zendesk — criar/atualizar/consultar tickets",
    hubspot:     "HubSpot — criar contactos, negócios e tickets",
    slack:       "Slack — enviar mensagens e listar canais",
    rest:        "REST API — chamar endpoints externos (OutSystems, etc.)",
  };
  return `Integração ativa: ${labels[ig.service] || ig.service}. Tens ferramentas disponíveis para interagir com este sistema em tempo real. Usa-as sempre que o utilizador pedir. Confirma os dados antes de criar registos. Após criar, informa o utilizador com o identificador real devolvido pela ferramenta.`;
}

// --- Azure ---------------------------------------------------------------
async function fetchRetry(url, opts, tries = 3) {
  for (let i = 1; ; i++) {
    try { return await fetch(url, opts); }
    catch (e) {
      if (i >= tries) throw e;
      console.warn(`Rede: ${e.cause?.code || e.message}; nova tentativa (${i}/${tries - 1})`);
      await new Promise((r) => setTimeout(r, 400 * i));
    }
  }
}
async function speechToken() {
  if (!SPEECH_KEY || !SPEECH_REGION) throw new Error("Falta SPEECH_KEY/SPEECH_REGION no .env");
  const tokRes = await fetchRetry(`https://${SPEECH_REGION}.api.cognitive.microsoft.com/sts/v1.0/issueToken`, {
    method: "POST", headers: { "Ocp-Apim-Subscription-Key": SPEECH_KEY, "Content-Length": "0" },
  });
  if (!tokRes.ok) throw new Error(`Speech token falhou (${tokRes.status})`);
  const token = await tokRes.text();
  let ice = null;
  try {
    const r = await fetchRetry(`https://${SPEECH_REGION}.tts.speech.microsoft.com/cognitiveservices/avatar/relay/token/v1`, {
      headers: { "Ocp-Apim-Subscription-Key": SPEECH_KEY },
    });
    if (r.ok) ice = await r.json();
  } catch {}
  return { token, region: SPEECH_REGION, ice };
}

const LANG_NAMES = {
  "pt-PT": "português europeu", "pt-BR": "português do Brasil", "en-US": "inglês", "en-GB": "inglês britânico",
  "es-ES": "espanhol", "fr-FR": "francês", "de-DE": "alemão", "it-IT": "italiano", "nl-NL": "neerlandês",
  "zh-CN": "chinês mandarim", "ja-JP": "japonês", "ar-SA": "árabe", "hi-IN": "hindi",
};

function systemPrompt(a, lang, knowledge) {
  const allowed = a.languages.join(", ");
  const langRule = lang && lang !== "auto"
    ? `O utilizador está a falar ${LANG_NAMES[lang] || lang}. Responde nessa língua e começa com a etiqueta [[${lang}]].`
    : `Deteta a língua do utilizador e responde nela. Começa SEMPRE a resposta com a etiqueta da língua, ex.: [[pt-PT]]. Línguas possíveis: ${allowed}. Se a língua do utilizador não estiver na lista, usa a mais próxima.`;
  return [
    `És ${a.name}${a.role ? `, ${a.role}` : ""}.`,
    a.instructions,
    knowledge ? `\nInformação de referência:\n"""\n${knowledge}\n"""` : "",
    `\nRegras de conversa:`,
    `- Estás a falar em voz alta através de um avatar, numa conversa ao vivo. Fala como uma pessoa: frases curtas, tom caloroso, 1 a 3 frases (máximo ~60 palavras), salvo se pedirem detalhe.`,
    `- Começa logo pela resposta, sem repetir a pergunta nem frases de enchimento. Quando fizer sentido, termina com uma pergunta curta para manter a conversa.`,
    `- Escreve para ser ouvido, não lido: frases curtas e completas. Sem parênteses, enumerações longas nem símbolos. Usa vírgulas para pausas naturais.`,
    `- Sem markdown, listas, emojis, URLs ou símbolos que não se leiam em voz alta.`,
    `- Sobre a organização, não acrescentes pormenores que não estejam na informação de referência.`,
    `- Em português usa SEMPRE português europeu: "está a fazer" e não "está fazendo", "ecrã", "telemóvel", "equipa". Trata o utilizador na 3.ª pessoa ("pode", "deseja"), sem "tu" nem "você".`,
    `- Se não souberes algo, di-lo com franqueza; não inventes.`,
    `- ${langRule}`,
    PUBLIC_GUEST_MODE ? "" : integrationPrompt(a.integration),
  ].filter(Boolean).join("\n");
}

async function callChat(messages, tools, withReasoningFlag) {
  const body = { model: DEPLOYMENT, messages, stream: true, max_completion_tokens: 800 };
  if (tools.length) body.tools = tools;
  if (withReasoningFlag) body.reasoning_effort = "none";
  return fetchRetry(OPENAI_BASE + "chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "api-key": env("AZURE_OPENAI_API_KEY") },
    body: JSON.stringify(body),
  });
}

async function readStream(up) {
  const decoder = new TextDecoder();
  let buf = "", reply = "";
  const toolMap = {};
  for await (const chunk of up.body) {
    buf += decoder.decode(chunk, { stream: true });
    const lines = buf.split("\n"); buf = lines.pop();
    for (const line of lines) {
      const data = line.replace(/^data:\s*/, "").trim();
      if (!data || data === "[DONE]" || !line.startsWith("data:")) continue;
      let parsed; try { parsed = JSON.parse(data); } catch { continue; }
      const delta = parsed.choices?.[0]?.delta;
      if (!delta) continue;
      if (delta.content) reply += delta.content;
      for (const tc of delta.tool_calls || []) {
        if (!toolMap[tc.index]) toolMap[tc.index] = { id: "", name: "", argsBuf: "" };
        if (tc.id)                  toolMap[tc.index].id      += tc.id;
        if (tc.function?.name)      toolMap[tc.index].name    += tc.function.name;
        if (tc.function?.arguments) toolMap[tc.index].argsBuf += tc.function.arguments;
      }
    }
  }
  return { reply, calls: Object.values(toolMap).filter((t) => t.name) };
}

async function chat(req, res) {
  if (PUBLIC_GUEST_MODE && !allowPublicChat()) {
    res.writeHead(429, { "Content-Type": "application/json; charset=utf-8", "Retry-After": "60" });
    return res.end(JSON.stringify({ error: "Limite temporário de conversas atingido. Tente novamente dentro de um minuto." }));
  }
  const { avatarId, avatar: inline, messages = [], lang = "auto", session = {} } = await readJson(req, PUBLIC_GUEST_MODE ? 100_000 : 200_000);
  const avatar = avatarId === "preview" && inline
    ? cleanAvatar(PUBLIC_GUEST_MODE ? { ...inline, instructions: "És um avatar de demonstração simpático. Responde a perguntas gerais de forma segura e concisa.", knowledge: "", integration: null } : inline, "preview")
    : (await loadAvatars()).find((a) => a.id === avatarId);
  if (!avatar) return send(res, 404, { error: "Avatar não encontrado" });

  const history = messages.slice(PUBLIC_GUEST_MODE ? -8 : -16).map((m) => ({
    role: m.role === "assistant" ? "assistant" : "user", content: str(m.content, PUBLIC_GUEST_MODE ? 1500 : 4000),
  }));
  const knowledge = await knowledgeFor(avatar, history);
  const tools = PUBLIC_GUEST_MODE ? [] : integrationTools(avatar.integration);
  const msgs = [{ role: "system", content: systemPrompt(avatar, lang, knowledge) }, ...history];

  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-cache" });

  let fullReply = "";
  for (let round = 0; round < 5; round++) {
    let up = await callChat(msgs, tools, true);
    if (up.status === 400) up = await callChat(msgs, tools, false);
    if (!up.ok) { const d = (await up.text()).slice(0, 300); console.error("OpenAI:", up.status, d); res.end(); return; }

    const { reply, calls } = await readStream(up);

    if (!calls.length) {
      res.write(reply);
      fullReply += reply;
      break;
    }
    // Executa as tools e continua o ciclo
    msgs.push({
      role: "assistant", content: reply || null,
      tool_calls: calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.argsBuf } })),
    });
    for (const tc of calls) {
      let result;
      try {
        const action = toolToAction(tc.name, JSON.parse(tc.argsBuf));
        result = action ? await runIntegrationAction(avatar.integration, action) : { error: "Ferramenta desconhecida" };
      } catch (e) { result = { error: e.message }; }
      console.log(`Tool ${tc.name}:`, result);
      msgs.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify(result) });
    }
  }
  res.end();

  const tag = fullReply.match(/^\s*\[\[([a-zA-Z]{2,3}-[a-zA-Z]{2,4})\]\]\s*/);
  const replyLang = tag?.[1] || (lang !== "auto" ? lang : "");
  const question = history.filter((m) => m.role === "user").at(-1)?.content || "";
  if (!PUBLIC_GUEST_MODE) {
    await logTurn(session.id, avatar, session, [
      { role: "user", content: question, lang: lang !== "auto" ? lang : replyLang },
      { role: "assistant", content: tag ? fullReply.slice(tag[0].length).trim() : fullReply.trim(), lang: replyLang },
    ]).catch((e) => console.error("Histórico:", e.message));
  }
}

// --- HTTP ----------------------------------------------------------------
function send(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}
async function readJson(req, limit = 200_000) {
  let raw = "";
  for await (const c of req) { raw += c; if (raw.length > limit) throw new Error("Pedido demasiado grande"); }
  return raw ? JSON.parse(raw) : {};
}
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon" };

async function serveStatic(req, res) {
  const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = path.normalize(path.join(PUBLIC, url === "/" ? "index.html" : url));
  if (!file.startsWith(PUBLIC)) return send(res, 403, { error: "Proibido" });
  try {
    const data = await fs.readFile(file);
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch { send(res, 404, { error: "Não encontrado" }); }
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://x");
  try {
    const admin = isAppAuthenticated(req);
    if (PUBLIC_GUEST_MODE && !admin && (
      (pathname === "/api/avatars" && req.method !== "GET" && !PUBLIC_AVATAR_EDITOR) ||
      (pathname.startsWith("/api/avatars/") && (!PUBLIC_AVATAR_EDITOR || /\/docs(?:\/|$)/.test(pathname))) ||
      pathname === "/api/integration" ||
      pathname === "/api/conversations" ||
      pathname.startsWith("/api/conversations/")
    )) return send(res, 401, { error: "Inicie sessão para administrar os avatares." });

    if (pathname === "/api/config" && req.method === "GET")
      return send(res, 200, { speechRegion: SPEECH_REGION, hasSpeech: !!(SPEECH_KEY && SPEECH_REGION),
        hasModel: !!(env("AZURE_OPENAI_ENDPOINT") && env("AZURE_OPENAI_API_KEY")), deployment: DEPLOYMENT,
        publicMode: PUBLIC_GUEST_MODE, publicEditor: PUBLIC_AVATAR_EDITOR,
        isAdmin: PUBLIC_GUEST_MODE && admin });

    if (pathname === "/api/speech-token" && req.method === "GET") return send(res, 200, await speechToken());
    if (pathname === "/api/chat" && req.method === "POST") return await chat(req, res);

    if (pathname === "/api/conversations" && req.method === "GET") {
      await fs.mkdir(CONVOS, { recursive: true });
      const files = (await fs.readdir(CONVOS)).filter((f) => f.endsWith(".json"));
      const all = (await Promise.all(files.map((f) => readConv(f.slice(0, -5))))).filter(Boolean);
      return send(res, 200, all.map(summary).sort((a, b) => b.startedAt.localeCompare(a.startedAt)));
    }
    const cm = pathname.match(/^\/api\/conversations\/([\w-]+)(\/end)?$/);
    if (cm && validSid(cm[1])) {
      if (req.method === "POST" && cm[2]) {
        const c = await readConv(cm[1]);
        if (c) { c.endedAt = new Date().toISOString(); await writeConv(c); }
        return send(res, 200, { ok: true });
      }
      if (req.method === "GET") { const c = await readConv(cm[1]); return c ? send(res, 200, c) : send(res, 404, { error: "Conversa não encontrada" }); }
      if (req.method === "DELETE") { await fs.rm(convFile(cm[1]), { force: true }); return send(res, 200, { ok: true }); }
    }

    if (pathname === "/api/avatars" && req.method === "GET") return send(res, 200, (await loadAvatars()).map((avatar) => publicAvatar(avatar, admin)));
    if (pathname === "/api/avatars" && req.method === "POST") {
      const list = await loadAvatars();
      const body = await readJson(req);
      const slug = str(body.name, 30).toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "avatar";
      const input = PUBLIC_GUEST_MODE && !admin ? { ...body, docs: [], integration: null } : body;
      const a = cleanAvatar(input, `${slug}-${crypto.randomBytes(3).toString("hex")}`);
      list.push(a); await saveAvatars(list);
      return send(res, 201, publicAvatar(a, admin));
    }
    const m = pathname.match(/^\/api\/avatars\/([\w-]+)$/);
    if (m) {
      const list = await loadAvatars();
      const i = list.findIndex((a) => a.id === m[1]);
      if (i < 0) return send(res, 404, { error: "Avatar não encontrado" });
      if (req.method === "PUT") {
        const current = list[i];
        const body = await readJson(req);
        const guestEdit = PUBLIC_GUEST_MODE && !admin;
        const updated = cleanAvatar({ ...body, docs: current.docs, integration: guestEdit ? current.integration : body.integration }, m[1]);
        if (!guestEdit) updated.integration = preserveIntegrationSecrets(updated.integration, current.integration);
        list[i] = updated;
        await saveAvatars(list); return send(res, 200, publicAvatar(updated, admin));
      }
      if (req.method === "DELETE") {
        list.splice(i, 1); await saveAvatars(list);
        await fs.rm(path.join(DOCS, m[1]), { recursive: true, force: true });
        return send(res, 200, { ok: true });
      }
    }

    const dm = pathname.match(/^\/api\/avatars\/([\w-]+)\/docs(?:\/([\w-]+))?$/);
    if (dm) {
      const list = await loadAvatars();
      const a = list.find((x) => x.id === dm[1]);
      if (!a) return send(res, 404, { error: "Avatar não encontrado" });
      a.docs = a.docs || [];
      if (req.method === "POST" && !dm[2]) {
        const body = await readJson(req, 3_000_000);
        const src = body.url ? await fetchPage(str(body.url, 2000)) : { name: str(body.name, 120), text: String(body.text || "") };
        const text = src.text.replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").trim().slice(0, MAX_DOC);
        if (text.length < 20) return send(res, 400, { error: "Não foi possível extrair texto deste documento." });
        const doc = { id: crypto.randomBytes(5).toString("hex"), name: src.name || "Documento", chars: text.length, source: body.url ? "web" : "ficheiro" };
        await fs.mkdir(path.join(DOCS, a.id), { recursive: true });
        await fs.writeFile(docFile(a.id, doc.id), text, "utf8");
        a.docs.push(doc); await saveAvatars(list);
        return send(res, 201, doc);
      }
      if (req.method === "DELETE" && dm[2]) {
        a.docs = a.docs.filter((d) => d.id !== dm[2]);
        await fs.rm(docFile(a.id, dm[2]), { force: true });
        await saveAvatars(list);
        return send(res, 200, { ok: true });
      }
    }

    if (pathname === "/api/integration" && req.method === "POST") {
      const { avatarId, action } = await readJson(req);
      const list = await loadAvatars();
      const av = list.find((a) => a.id === avatarId);
      if (!av?.integration) return send(res, 400, { error: "Este avatar não tem integração configurada" });
      try { return send(res, 200, await runIntegrationAction(av.integration, action)); }
      catch (e) { console.error("Integração:", e.message); return send(res, 502, { error: e.message }); }
    }

    if (pathname.startsWith("/api/")) return send(res, 404, { error: "Rota desconhecida" });
    return serveStatic(req, res);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 500, { error: e.message }); else res.end();
  }
});

server.on("error", (e) => {
  if (e.code === "EADDRINUSE") {
    console.log(`A porta ${PORT} já está ocupada: o Estúdio de Avatares provavelmente já está a correr em http://localhost:${PORT}`);
    process.exit(0);
  }
  throw e;
});
server.listen(PORT, "0.0.0.0", () => {
  console.log(`Estúdio de Avatares em http://localhost:${PORT}`);
  console.log(`Modelo: ${DEPLOYMENT} | Speech: ${SPEECH_REGION || "(sem região)"}`);
});
