#!/usr/bin/env node
// خادم MCP لترجمان (stdio).
// القراءة: D1 مباشرة — محلياً بفتح ملف SQLite للقراءة فقط (سريع)، وللإنتاج عبر wrangler (TURJUMAN_TARGET=remote).
// الكتابة: عبر /api بحساب إداري لتمرّ بالتحقق والصلاحيات والإشعارات (لا كتابة مباشرة في D1).
// لا أداة SQL حرّة: جدول users فيه كلمات المرور المشفّرة ولا يُعرض (قاعدة 3).
// الإعداد: متغيرات البيئة أو mcp/config.local.json (مستثنى من git): {target, centerId, apiUrl, username, password}
// المخرجات مختصرة عمداً (جداول TSV، ردود سطر واحد) لتقليل التوكنز.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { z } from "zod";
import { SURAHS } from "../shared/quran-data.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const fileConfig = (() => {
  const path = join(ROOT, "mcp", "config.local.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
})();
const cfg = (env, key, fallback) => process.env[env] || fileConfig[key] || fallback;

const TARGET = cfg("TURJUMAN_TARGET", "target", "local") === "remote" ? "remote" : "local";
const CENTER_ID = cfg("TURJUMAN_CENTER_ID", "centerId", "obai-01");
const API_URL = cfg("TURJUMAN_API_URL", "apiUrl", "http://localhost:8787").replace(/\/$/, "");
const USERNAME = cfg("TURJUMAN_USERNAME", "username", "");
const PASSWORD = cfg("TURJUMAN_PASSWORD", "password", "");

/* ============================ الوصول إلى D1 ============================ */
const run = promisify(execFile);
const lit = (v) => (v === null ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

let localDb;
async function openLocal() {
  if (localDb) return localDb;
  const dir = join(ROOT, ".wrangler", "state", "v3", "d1", "miniflare-D1DatabaseObject");
  const file = readdirSync(dir).filter((f) => f.endsWith(".sqlite") && f !== "metadata.sqlite")
    .map((f) => join(dir, f)).sort((a, b) => statSync(b).size - statSync(a).size)[0];
  if (!file) throw new Error("لا توجد قاعدة D1 محلية؛ شغّل npm run db:migrate:local");
  const { DatabaseSync } = await import("node:sqlite");
  return (localDb = new DatabaseSync(file, { readOnly: true }));
}

// قراءة الإنتاج عبر واجهة D1 الرسمية من Cloudflare بتوكن «D1 Read» — لا تعتمد على حساب wrangler المسجَّل.
const CF_TOKEN = cfg("TURJUMAN_CF_TOKEN", "cfApiToken", "");
const CF_ACCOUNT = cfg("TURJUMAN_CF_ACCOUNT", "cfAccountId", "8226251ab3d38fe7d9b5c70f0a13ca14");
const CF_DB = cfg("TURJUMAN_CF_DB", "cfDatabaseId", "d0bbbb7c-780f-4093-9bd5-06b8446c64f7");

async function d1Http(body) {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT}/d1/database/${CF_DB}/query`, {
    method: "POST",
    headers: { authorization: `Bearer ${CF_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.success) throw new Error(`D1: ${json.errors?.map((e) => e.message).join("، ") || res.status}`);
  return json.result.map((r) => r.results ?? []);
}

/** استعلام SELECT بمعاملات `?`. محلياً وعبر HTTP معاملات حقيقية؛ عبر wrangler تُضمَّن بعد تهريبها لأنه لا يقبل معاملات. */
async function q(sql, params = []) {
  if (TARGET === "local") return (await openLocal()).prepare(sql).all(...params);
  if (CF_TOKEN) {
    // واجهة HTTP تقبل المعاملات نصوصاً فقط: الأعداد (مُتحقَّق منها بـ zod) تُضمَّن مباشرة
    const textParams = [];
    let i = 0;
    const prepared = sql.replace(/\?/g, () => {
      const v = params[i++];
      if (typeof v === "number") return String(v);
      textParams.push(v);
      return "?";
    });
    return (await d1Http({ sql: prepared, params: textParams }))[0];
  }
  let i = 0;
  const inlined = sql.replace(/\?/g, () => lit(params[i++]));
  const { stdout } = await run(process.execPath, [join(ROOT, "node_modules", "wrangler", "bin", "wrangler.js"), "d1", "execute", "turjuman-v2-db", "--remote", "--json", "--command", inlined],
    { cwd: ROOT, maxBuffer: 32 * 1024 * 1024, timeout: 60_000 });
  return JSON.parse(stdout)[0]?.results ?? [];
}

/** عدة استعلامات بلا معاملات في استدعاء wrangler واحد (كل استدعاء للإنتاج يكلّف ثوانٍ). */
async function qMany(sqls) {
  if (TARGET === "local") return Promise.all(sqls.map((sql) => q(sql)));
  if (CF_TOKEN) return d1Http({ batch: sqls.map((sql) => ({ sql })) });
  const { stdout } = await run(process.execPath, [join(ROOT, "node_modules", "wrangler", "bin", "wrangler.js"), "d1", "execute", "turjuman-v2-db", "--remote", "--json", "--command", sqls.join(";\n")],
    { cwd: ROOT, maxBuffer: 32 * 1024 * 1024, timeout: 60_000 });
  return JSON.parse(stdout).map((r) => r.results ?? []);
}

/* ============================ أدوات مساعدة ============================ */
/** توحيد الكتابة العربية للمطابقة: حذف التشكيل والتطويل، توحيد الهمزات والتاء المربوطة والألف المقصورة. */
const norm = (s) => String(s).replace(/[ً-ٰٟـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/\s+/g, " ").trim().toLowerCase();

const SURAH_NORM = SURAHS.map(([name]) => norm(name));
function surahNumber(token) {
  const t = norm(token).replace(/^سوره /, "");
  if (/^\d+$/.test(t)) return Number(t);
  const exact = SURAH_NORM.indexOf(t);
  if (exact >= 0) return exact + 1;
  const loose = SURAH_NORM.findIndex((n) => n === `ال${t}` || n.replace(/^ال/, "") === t.replace(/^ال/, ""));
  if (loose >= 0) return loose + 1;
  throw new Error(`سورة غير معروفة: ${token}`);
}
const ayahs = (surah) => SURAHS[surah - 1][1];

/** «البقرة 5» أو «2:5» أو «البقرة» (بلا آية = أول السورة للبداية وآخرها للنهاية). */
function parsePos(text, edge) {
  const m = String(text).trim().match(/^(.+?)[\s:]+(\d+)$/);
  const surah = surahNumber(m ? m[1] : text);
  if (surah < 1 || surah > 114) throw new Error(`رقم سورة غير صالح: ${text}`);
  const ayah = m ? Number(m[2]) : edge === "end" ? ayahs(surah) : 1;
  if (ayah < 1 || ayah > ayahs(surah)) throw new Error(`${SURAHS[surah - 1][0]} آياتها ${ayahs(surah)}`);
  return { surah, ayah };
}
const fmtPos = (p) => `${SURAHS[p.surah - 1][0]} ${p.ayah}`;

/** أول آية بعد آخر موضع محفوظ (مثل nextStart في shared/quran.ts). */
function nextStart(direction, surah, ayah) {
  if (ayah < ayahs(surah)) return { surah, ayah: ayah + 1 };
  const s = direction === "descending" ? surah - 1 : surah + 1;
  return s >= 1 && s <= 114 ? { surah: s, ayah: 1 } : null;
}

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Hebron" }).format(new Date());

/** جدول TSV مضغوط: سطر عناوين ثم الصفوف. أقل توكنز بكثير من JSON. */
function tsv(rows) {
  if (!rows.length) return "لا نتائج";
  const keys = Object.keys(rows[0]);
  return [keys.join("\t"), ...rows.map((r) => keys.map((k) => (r[k] ?? "")).join("\t"))].join("\n");
}

const ok = (text) => ({ content: [{ type: "text", text }] });
const bad = (text) => ({ isError: true, content: [{ type: "text", text }] });
const guard = (fn) => async (args) => {
  try {
    return await fn(args);
  } catch (error) {
    return bad(error instanceof Error ? error.message : String(error));
  }
};

/* ===================== تحديد الطالب والحلقة بالاسم ===================== */
let cache = { at: 0, students: [], circles: [] };
async function refs(force = false) {
  if (!force && Date.now() - cache.at < 60_000) return cache;
  const center = lit(CENTER_ID);
  const [students, circles] = await qMany([
    `SELECT s.id, s.name, s.direction, s.last_surah AS lastSurah, s.last_ayah AS lastAyah, s.circle_id AS circleId, c.name AS circle
       FROM students s LEFT JOIN circles c ON c.id = s.circle_id WHERE s.center_id = ${center} AND s.archived_at IS NULL`,
    `SELECT id, name, category FROM circles WHERE center_id = ${center} AND active = 1`
  ]);
  return (cache = { at: Date.now(), students, circles });
}

function pick(list, query, label, describe) {
  const exactId = list.find((x) => x.id === query);
  if (exactId) return exactId;
  const n = norm(query);
  const exact = list.filter((x) => norm(x.name) === n);
  if (exact.length === 1) return exact[0];
  const words = n.split(" ");
  const hits = exact.length ? exact : list.filter((x) => words.every((w) => norm(x.name).includes(w)));
  if (hits.length === 1) return hits[0];
  if (!hits.length) throw new Error(`${label} غير موجود: ${query}`);
  throw new Error(`أكثر من ${label} يطابق «${query}»، حدّد أكثر:\n${hits.slice(0, 8).map(describe).join("\n")}`);
}
const findStudent = async (query, force) => pick((await refs(force)).students, query, "طالب", (s) => `${s.name} (${s.circle ?? "بلا حلقة"}) ${s.id}`);
const findCircle = async (query) => pick((await refs()).circles, query, "حلقة", (c) => `${c.name} ${c.id}`);

/* ============================ الـ API ============================ */
let cookie = "";
async function api(method, path, body, retry = true) {
  if (!cookie) {
    if (!USERNAME || !PASSWORD) throw new Error("للكتابة: ضع username وpassword لحساب إداري في mcp/config.local.json");
    const res = await fetch(`${API_URL}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ centerId: CENTER_ID, username: USERNAME, password: PASSWORD })
    }).catch(() => { throw new Error(`الخادم لا يستجيب على ${API_URL} (محلياً: npm run dev)`); });
    if (!res.ok) throw new Error(`فشل الدخول: ${await errorText(res)}`);
    cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  }
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { "content-type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (res.status === 401 && retry) {
    cookie = "";
    return api(method, path, body, false);
  }
  if (!res.ok) throw new Error(await errorText(res));
  cache.at = 0; // أي كتابة قد تغيّر الطلاب أو مواضعهم
  const text = await res.text();
  try { return JSON.parse(text); } catch { return text; }
}
async function errorText(res) {
  const text = await res.text();
  try { return JSON.parse(text).error ?? text; } catch { return `${res.status} ${text.slice(0, 200)}`; }
}
/** ردّ مختصر: يحذف ok ويطبع الباقي key=value. */
const brief = (r) => (r && typeof r === "object" ? Object.entries(r).filter(([k]) => k !== "ok").map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : v}`).join(" ") || "تم" : String(r));

/* ============================ الأدوات ============================ */
const server = new McpServer({ name: "turjuman", version: "0.2.0" });
const R = { readOnlyHint: true, openWorldHint: false };
const W = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const POS = z.string().min(1).max(40);
const POS_HINT = "الموضع: «البقرة 5» أو «2:5»؛ السورة وحدها = أولها في البداية وآخرها في النهاية";

// ---------- قراءة ----------
server.registerTool("list_circles", { description: "الحلقات ومعلموها وعدد طلابها", annotations: R }, guard(async () => ok(tsv(await q(`
  SELECT c.name, c.category AS cat, c.level_key AS level,
         (SELECT COUNT(*) FROM students s WHERE s.circle_id = c.id AND s.archived_at IS NULL) AS n,
         (SELECT GROUP_CONCAT(u.display_name, '، ') FROM circle_teachers ct JOIN users u ON u.id = ct.teacher_id WHERE ct.circle_id = c.id) AS teachers
    FROM circles c WHERE c.center_id = ? AND c.active = 1 ORDER BY c.name`, [CENTER_ID])))));

server.registerTool("list_students", {
  description: "الطلاب، بفلترة اختيارية بالحلقة أو جزء من الاسم",
  inputSchema: { circle: z.string().optional(), search: z.string().optional(), archived: z.boolean().optional() },
  annotations: R
}, guard(async ({ circle, search, archived }) => {
  let rows = archived
    ? await q(`SELECT s.id, s.name, c.name AS circle, s.archive_reason AS reason FROM students s LEFT JOIN circles c ON c.id = s.circle_id
               WHERE s.center_id = ? AND s.archived_at IS NOT NULL ORDER BY s.name`, [CENTER_ID])
    : (await refs()).students.map((s) => ({ name: s.name, circle: s.circle ?? "", last: s.lastAyah ? fmtPos({ surah: s.lastSurah, ayah: s.lastAyah }) : `${SURAHS[s.lastSurah - 1][0]} 0`, id: s.id }));
  if (circle) { const c = await findCircle(circle); rows = rows.filter((r) => r.circle === c.name); }
  if (search) { const n = norm(search); rows = rows.filter((r) => norm(r.name).includes(n)); }
  return ok(tsv(rows.sort((a, b) => `${a.circle}${a.name}`.localeCompare(`${b.circle}${b.name}`, "ar"))));
}));

server.registerTool("get_student", {
  description: "ملف طالب (بالاسم أو المعرّف) وآخر سجلاته",
  inputSchema: { student: z.string(), records: z.number().int().min(0).max(60).default(7) },
  annotations: R
}, guard(async ({ student, records }) => {
  const s = await findStudent(student);
  const [p] = await q(`SELECT s.national_id AS nid, s.birth, s.gender, s.direction, s.memorized_parts AS parts, s.ajkam_course AS ajkam,
      g.name AS guardian, g.call_phone AS phone FROM students s LEFT JOIN guardians g ON g.id = s.guardian_id WHERE s.id = ?`, [s.id]);
  const recs = await q(`SELECT date, attendance AS att, from_surah||':'||from_ayah AS "from", to_surah||':'||to_ayah AS "to", pages, grade,
      review_pages AS rev, review_grade AS rgrade, note FROM daily_records WHERE center_id = ? AND student_id = ? ORDER BY date DESC LIMIT ?`, [CENTER_ID, s.id, records]);
  const next = nextStart(s.direction, s.lastSurah, s.lastAyah);
  return ok(`${s.name} | ${s.circle ?? "بلا حلقة"} | ${s.id}\n${Object.entries(p).map(([k, v]) => `${k}=${v ?? ""}`).join(" ")}\nالتالي: ${next ? fmtPos(next) : "أتمّ"}\n${recs.length ? tsv(recs) : ""}`);
}));

server.registerTool("daily_records", {
  description: "سجلات يوم (افتراضياً اليوم)، اختيارياً لحلقة",
  inputSchema: { date: DATE.optional(), circle: z.string().optional() },
  annotations: R
}, guard(async ({ date = today(), circle }) => {
  const c = circle ? await findCircle(circle) : null;
  return ok(tsv(await q(`
    SELECT s.name, c.name AS circle, d.attendance AS att, d.from_surah||':'||d.from_ayah AS "from", d.to_surah||':'||d.to_ayah AS "to",
           d.pages, d.grade, d.review_pages AS rev, d.note
      FROM daily_records d JOIN students s ON s.id = d.student_id LEFT JOIN circles c ON c.id = COALESCE(d.circle_id, s.circle_id)
     WHERE d.center_id = ? AND d.date = ? ${c ? "AND COALESCE(d.circle_id, s.circle_id) = ?" : ""} ORDER BY c.name, s.name`,
  c ? [CENTER_ID, date, c.id] : [CENTER_ID, date])));
}));

server.registerTool("attendance_summary", {
  description: "الحضور والصفحات لكل حلقة في فترة",
  inputSchema: { from: DATE, to: DATE.optional() },
  annotations: R
}, guard(async ({ from, to = today() }) => ok(tsv(await q(`
  SELECT c.name AS circle, SUM(d.attendance = 'present') AS present, SUM(d.attendance = 'late') AS late, SUM(d.attendance = 'absent') AS absent,
         SUM(d.attendance = 'excused') AS excused, SUM(d.pages) AS pages, SUM(d.review_pages) AS rev
    FROM daily_records d JOIN students s ON s.id = d.student_id LEFT JOIN circles c ON c.id = COALESCE(d.circle_id, s.circle_id)
   WHERE d.center_id = ? AND d.date BETWEEN ? AND ? GROUP BY c.name ORDER BY c.name`, [CENTER_ID, from, to])))));

server.registerTool("recent_audit", {
  description: "آخر عمليات سجل التدقيق",
  inputSchema: { limit: z.number().int().min(1).max(100).default(20) },
  annotations: R
}, guard(async ({ limit }) => ok(tsv(await q(`
  SELECT datetime(a.created_at / 1000, 'unixepoch', '+3 hours') AS at, u.display_name AS who, a.action, a.entity, a.details
    FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE a.center_id = ? ORDER BY a.created_at DESC LIMIT ?`, [CENTER_ID, limit])))));

// ---------- كتابة ----------
server.registerTool("add_student", {
  description: "إضافة طالب مع ولي أمره (يُعاد استخدام ولي الأمر إن وُجد برقم هويته)",
  inputSchema: {
    name: z.string().describe("الاسم الرباعي"),
    nationalId: z.string(),
    birth: DATE,
    gender: z.enum(["male", "female"]),
    circle: z.string().optional(),
    guardianName: z.string(),
    guardianPhone: z.string().describe("05xxxxxxxx"),
    guardianNationalId: z.string().optional(),
    guardianWhatsapp: z.string().optional().describe("الافتراضي = guardianPhone"),
    relation: z.enum(["father", "mother", "grandfather", "grandmother", "paternal_uncle", "paternal_aunt", "maternal_uncle", "maternal_aunt", "brother", "sister", "other"]).default("father"),
    direction: z.enum(["descending", "ascending"]).default("descending"),
    last: POS.optional().describe(`آخر موضع محفوظ. ${POS_HINT}`),
    monthlyPlanPages: z.number().int().min(0).optional()
  },
  annotations: W
}, guard(async (a) => {
  const circleId = a.circle ? (await findCircle(a.circle)).id : null;
  const last = a.last ? parsePos(a.last, "end") : null;
  const r = await api("POST", "/api/students", {
    name: a.name, nationalId: a.nationalId, birth: a.birth, gender: a.gender, circleId, direction: a.direction,
    guardianRelation: a.relation, monthlyPlanPages: a.monthlyPlanPages ?? 0,
    ...(last ? { lastSurah: last.surah, lastAyah: last.ayah } : {}),
    guardian: { name: a.guardianName, callPhone: a.guardianPhone, waCc: "970", waNational: a.guardianWhatsapp ?? a.guardianPhone, nationalId: a.guardianNationalId ?? "" }
  });
  return ok(`✓ أضيف ${a.name} ${brief(r)}`);
}));

const dailyItem = z.object({
  student: z.string(),
  attendance: z.enum(["present", "late", "absent", "excused", "not_memorized"]).default("present"),
  to: POS.optional().describe("نهاية الحفظ الجديد"),
  from: POS.optional().describe("بداية الحفظ؛ تُستنتج من آخر موضع إن حُذفت"),
  grade: z.string().optional(),
  reviewFrom: POS.optional(),
  reviewTo: POS.optional(),
  reviewGrade: z.string().optional(),
  note: z.string().optional().describe("إجبارية للمتأخر والمعذور")
});
server.registerTool("record_daily", {
  description: `تسجيل التسميع/الحضور اليومي لطالب أو عدة طلاب دفعة واحدة. ${POS_HINT}. التقديرات: ممتاز، جيد جداً، جيد، مقبول، إعادة`,
  inputSchema: { date: DATE.optional().describe("الافتراضي اليوم"), items: z.array(dailyItem).min(1).max(60) },
  annotations: { ...W, idempotentHint: true }
}, guard(async ({ date = today(), items }) => {
  const lines = [];
  for (const it of items) {
    try {
      const s = await findStudent(it.student, true);
      const body = { studentId: s.id, date, attendance: it.attendance, grade: it.grade ?? "", note: it.note ?? "" };
      if (it.to) {
        const from = it.from ? parsePos(it.from, "start") : nextStart(s.direction, s.lastSurah, s.lastAyah);
        if (!from) throw new Error("أتمّ الطالب مساره");
        body.from = from;
        body.to = parsePos(it.to, "end");
      }
      if (it.reviewFrom || it.reviewTo) {
        if (!it.reviewFrom || !it.reviewTo) throw new Error("حدّد بداية المراجعة ونهايتها");
        body.review = { from: parsePos(it.reviewFrom, "start"), to: parsePos(it.reviewTo, "end"), grade: it.reviewGrade ?? "" };
      }
      const r = await api("POST", "/api/daily", body);
      const range = body.from ? ` ${fmtPos(body.from)}←${fmtPos(body.to)}` : "";
      lines.push(`✓ ${s.name}: ${it.attendance}${range} صفحات=${r.pages ?? 0}${r.reviewPages ? ` مراجعة=${r.reviewPages}` : ""}${r.offSchedule ? " (خارج الجدول)" : ""}`);
    } catch (error) {
      lines.push(`✗ ${it.student}: ${error instanceof Error ? error.message : error}`);
    }
  }
  return ok(`${date}\n${lines.join("\n")}`);
}));

server.registerTool("record_sard", {
  description: `تسجيل سرد (تجريبي أو نهائي). ${POS_HINT}`,
  inputSchema: { student: z.string(), stage: z.enum(["trial", "final"]), from: POS, to: POS, mistakes: z.number().int().min(0), alerts: z.number().int().min(0).default(0), date: DATE.optional() },
  annotations: W
}, guard(async (a) => {
  const s = await findStudent(a.student);
  const r = await api("POST", "/api/sard", { id: crypto.randomUUID(), studentId: s.id, date: a.date ?? today(), stage: a.stage, from: parsePos(a.from, "start"), to: parsePos(a.to, "end"), mistakes: a.mistakes, alerts: a.alerts });
  return ok(`✓ سرد ${s.name} ${brief(r)}`);
}));

server.registerTool("add_test", {
  description: "اختبار جديد: trial = تجريبي بدرجة تُسجَّل الآن؛ official = اقتراح اختبار رسمي (ينتظر اعتماد اللجنة). المدى: أجزاء (fromJuz/toJuz) أو سور (fromSurah/toSurah) أو نص حر",
  inputSchema: {
    kind: z.enum(["trial", "official"]),
    students: z.array(z.string()).min(1).max(50),
    parts: z.number().int().min(1).max(30),
    testType: z.enum(["single", "chain"]).default("single"),
    fromJuz: z.number().int().min(1).max(30).optional(),
    toJuz: z.number().int().min(1).max(30).optional(),
    fromSurah: z.string().optional(),
    toSurah: z.string().optional(),
    rangeText: z.string().optional(),
    score: z.number().min(0).optional().describe("مطلوبة لـ trial"),
    notes: z.string().optional(),
    date: DATE.optional()
  },
  annotations: W
}, guard(async (a) => {
  const range = a.fromJuz ? { kind: "juz", fromJuz: a.fromJuz, toJuz: a.toJuz ?? a.fromJuz }
    : a.fromSurah ? { kind: "surah", fromSurah: surahNumber(a.fromSurah), toSurah: surahNumber(a.toSurah ?? a.fromSurah) } : null;
  const common = { testType: a.testType, parts: a.parts, rangeText: a.rangeText ?? "", range };
  const ids = [];
  for (const name of a.students) ids.push((await findStudent(name)).id);
  if (a.kind === "official") return ok(`✓ اقتراح رسمي ${brief(await api("POST", "/api/tests/propose", { ...common, studentIds: ids }))}`);
  if (a.score === undefined) throw new Error("الدرجة مطلوبة للاختبار التجريبي");
  const lines = [];
  for (const [i, studentId] of ids.entries()) {
    const r = await api("POST", "/api/tests/trial", { ...common, id: crypto.randomUUID(), studentId, date: a.date ?? today(), score: a.score, notes: a.notes ?? "" });
    lines.push(`✓ ${a.students[i]} ${brief(r)}`);
  }
  return ok(lines.join("\n"));
}));

server.registerTool("move_student", {
  description: "نقل طالب إلى حلقة أخرى (السبب إلزامي قبل يوم 25 من الشهر)",
  inputSchema: { student: z.string(), circle: z.string(), reason: z.string().optional() },
  annotations: W
}, guard(async ({ student, circle, reason }) => {
  const s = await findStudent(student);
  const c = await findCircle(circle);
  return ok(`✓ نُقل ${s.name} إلى ${c.name} ${brief(await api("POST", `/api/students/${s.id}/move`, { circleId: c.id, reason: reason ?? "" }))}`);
}));

server.registerTool("archive_student", {
  description: "أرشفة طالب (قابلة للاسترجاع من الواجهة)",
  inputSchema: { student: z.string(), reason: z.string().min(2) },
  annotations: { ...W, destructiveHint: true }
}, guard(async ({ student, reason }) => {
  const s = await findStudent(student);
  await api("POST", `/api/students/${s.id}/archive`, { reason });
  return ok(`✓ أُرشف ${s.name}`);
}));

server.registerTool("send_announcement", {
  description: "إعلان يصل إشعاراً. audience: all | students (أولياء الأمور) | staff",
  inputSchema: { title: z.string(), body: z.string(), audience: z.enum(["all", "students", "staff"]), circle: z.string().optional().describe("لحصره بحلقة (لأولياء الأمور فقط)") },
  annotations: W
}, guard(async ({ title, body, audience, circle }) => {
  const scope = circle ? { scopeKind: "circle", scopeId: (await findCircle(circle)).id } : { scopeKind: "center" };
  return ok(`✓ أُرسل ${brief(await api("POST", "/api/announcements", { title, body, audience, ...scope }))}`);
}));

server.registerTool("api", {
  description: "استدعاء أي مسار /api آخر بالحساب الإداري (لما لا تغطيه الأدوات). مثال: PATCH /api/students/{id}",
  inputSchema: { method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]), path: z.string().regex(/^\/api\//), body: z.record(z.any()).optional() },
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false }
}, guard(async ({ method, path, body }) => {
  const r = await api(method, path, body);
  return ok(typeof r === "string" ? r : JSON.stringify(r));
}));

await server.connect(new StdioServerTransport());
console.error(`[turjuman-mcp] target=${TARGET} reads=${TARGET === "local" ? "sqlite" : CF_TOKEN ? "d1-http" : "wrangler"} center=${CENTER_ID} api=${API_URL} writes=${USERNAME ? "on" : "off"}`);
