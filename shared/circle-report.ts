import type { Direction } from "./constants";
import { ayahCount, completedJuz, countUniquePages, furthest, isValidRange, juzForPosition, nextStart, orderKey, pagesOfRange, planPercent, rangeDirection, surahName, type Position } from "./quran";

// نصوص تقارير الحلقة لمجموعة واتساب الأهالي (يومي/أسبوعي/شهري)، على قالب تقارير المحفّظ أنس تاية.

export interface ReportStudent { id: string; name: string; direction: Direction }
export interface ReportRecord {
  studentId: string; date: string; attendance: string;
  fromSurah: number | null; fromAyah: number | null; toSurah: number | null; toAyah: number | null;
  reviewFromSurah: number | null; reviewFromAyah: number | null; reviewToSurah: number | null; reviewToAyah: number | null;
  /** مراجعة عامة (تجهيز لاختبار أو سرد): تُكتب «مراجعة» وحدها */
  reviewGeneral?: boolean | number | null;
}
export interface ReportTest { studentId: string; date: string; rangeText: string; score: number | null; passed: boolean | number | null }

export const CLOSING_DUA = "نسأل الله أن يبارك في أبنائكم وأن يجعلهم من أهل القرآن وخاصّته. 🌿";
const DIVIDER = "——————————";
const WEEKDAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

const FIRST_PREFIXES = new Set(["عبد", "أبو", "ابو"]);
const FAMILY_PREFIXES = new Set(["أبو", "ابو", "عبد", "آل", "بن", "ابن"]);

/** الاسم الأول واسم العائلة، مع الأسماء المركّبة: «عبد الله …» و«… أبو راس» و«… عبد العال». */
export function shortName(full: string): string {
  const t = full.trim().split(/\s+/).filter(Boolean);
  const first = FIRST_PREFIXES.has(t[0]) ? 2 : 1;
  const family = t.length >= 2 && FAMILY_PREFIXES.has(t[t.length - 2]) ? 2 : 1;
  if (first + family >= t.length) return t.join(" ");
  return [...t.slice(0, first), ...t.slice(-family)].join(" ");
}

const pos = (surah: number | null, ayah: number | null): Position | null => (surah && ayah ? { surah, ayah } : null);

/** «سورة الطور (32 - آخرها) + الذاريات (1 - 35)»؛ السور الوسطى «كاملة». */
export function quranRangeText(from: Position, to: Position): string {
  const step = to.surah === from.surah ? 0 : to.surah > from.surah ? 1 : -1;
  const parts: string[] = [];
  for (let s = from.surah; ; s += step) {
    let a = s === from.surah ? from.ayah : 1;
    let b = s === to.surah ? to.ayah : ayahCount(s);
    if (a > b) [a, b] = [b, a];
    const end = ayahCount(s);
    const name = surahName(s);
    parts.push(a === 1 && b === end ? `${name} كاملة` : a === b ? `${name} (${a})` : `${name} (${a} - ${b === end ? "آخرها" : b})`);
    if (s === to.surah || step === 0) break;
  }
  return `سورة ${parts.join(" + ")}`;
}

function testText(t: ReportTest): string {
  const head = `اختبار ${t.rangeText} 📝`;
  if (t.passed === null || t.passed === undefined) return head;
  return t.passed ? `${head} — النتيجة: ${t.score ?? ""}%` : `${head} — غير مجاز`;
}

const attends = (a: string) => a === "present" || a === "late";

/** «الثلاثاء — 3 / 11 / 2026» */
export function dayHeading(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} — ${d} / ${m} / ${y}`;
}

export interface DailyReport { text: string; missing: string[] }

/** التقرير اليومي: سطر لكل من سمّع (حفظ + مراجعة + اختبار)، ثم المأذونون ومن لم يسمّع والغائبون. */
export function dailyReportText(date: string, students: ReportStudent[], records: ReportRecord[], tests: ReportTest[], withDua: boolean): DailyReport {
  const recordBy = new Map(records.filter((r) => r.date === date).map((r) => [r.studentId, r]));
  const lines: string[] = [];
  const excused: string[] = [], notMemorized: string[] = [], absent: string[] = [], missing: string[] = [];
  for (const s of students) {
    const name = shortName(s.name);
    const r = recordBy.get(s.id);
    const items: string[] = [];
    if (r && attends(r.attendance)) {
      const from = pos(r.fromSurah, r.fromAyah), to = pos(r.toSurah, r.toAyah);
      if (from && to) items.push(quranRangeText(from, to));
      const rFrom = pos(r.reviewFromSurah, r.reviewFromAyah), rTo = pos(r.reviewToSurah, r.reviewToAyah);
      if (rFrom && rTo) items.push(r.reviewGeneral ? "مراجعة" : `مراجعة ${quranRangeText(rFrom, rTo)}`);
    }
    for (const t of tests) if (t.studentId === s.id && t.date === date) items.push(testText(t));
    if (!r) missing.push(name);
    if (items.length) lines.push(`▪️ *${name}*: ${items.join(" + ")}`);
    else if (r?.attendance === "excused") excused.push(name);
    else if (r?.attendance === "not_memorized") notMemorized.push(name);
    else if (r?.attendance === "absent") absent.push(name);
  }
  const groups = [["🟡 *مأذون بعذر*", excused], ["⚠️ *لم يسمّع*", notMemorized], ["❌ *الغياب*", absent]] as const;
  const out = ["*تقرير التسميع اليومي*", `🗓️ ${dayHeading(date)}`];
  if (lines.length) out.push("", ...lines);
  const groupLines = groups.filter(([, names]) => names.length).map(([label, names]) => `${label}: ${names.join(" — ")}`);
  if (groupLines.length) out.push("", ...groupLines);
  if (withDua) out.push("", CLOSING_DUA);
  return { text: out.join("\n"), missing };
}

export interface ReportSard { studentId: string; date: string; stage: string; fromSurah: number; fromAyah: number; toSurah: number; toAyah: number; score: number; band: string }
export interface ReportPlan { studentId: string; memorizePages: number; reviewPages: number }

export interface StudentSummary {
  studentId: string; name: string;
  /** حاضر + متأخر + «مش حافظ» */
  attended: number; notMemorized: number; absent: number; excused: number;
  hifzPages: number; reviewPages: number;
  /** مقاطع الحفظ المتصلة في الفترة، مثل «سورة الزخرف (24 - آخرها) + الشورى (1 - 10)» */
  hifzRanges: string[];
  planPages: number; reviewPlanPages: number;
  /** الأجزاء التي أتمّها في الفترة، ومجموع محفوظه في آخرها */
  juzDone: number; juzTotal: number;
  tests: ReportTest[]; sards: ReportSard[];
}

/** الموضع السابق في مسار الحفظ (null عند بداية المسار). */
function prevInPath(direction: Direction, p: Position): Position | null {
  if (p.ayah > 1) return { surah: p.surah, ayah: p.ayah - 1 };
  const s = direction === "descending" ? p.surah + 1 : p.surah - 1;
  return s >= 1 && s <= 114 ? { surah: s, ayah: ayahCount(s) } : null;
}

/** يدمج نطاقات الحفظ المتتالية (أو المتداخلة) في مقاطع متصلة بترتيب التسجيل. */
function hifzSegments(direction: Direction, ranges: Array<{ from: Position; to: Position }>): Array<{ from: Position; to: Position }> {
  const segments: Array<{ from: Position; to: Position }> = [];
  for (const r of ranges) {
    const seg = segments[segments.length - 1];
    const after = seg ? nextStart(direction, seg.to) : null;
    if (seg && isValidRange(direction, r.from, r.to) && isValidRange(direction, seg.from, seg.to)
      && orderKey(direction, r.from) >= orderKey(direction, seg.from) && after && orderKey(direction, r.from) <= orderKey(direction, after)) {
      seg.to = furthest(direction, seg.to, r.to);
    } else segments.push({ ...r });
  }
  return segments;
}

/** نطاق السرد: «الجزء 30» أو «الأجزاء 29–30» إن طابق حدود الأجزاء، وإلا السور. */
export function sardRangeText(from: Position, to: Position): string {
  const [a, b] = orderKey("ascending", from) <= orderKey("ascending", to) ? [from, to] : [to, from];
  const juzA = juzForPosition(a), juzB = juzForPosition(b);
  const before = a.ayah > 1 ? { surah: a.surah, ayah: a.ayah - 1 } : a.surah > 1 ? { surah: a.surah - 1, ayah: ayahCount(a.surah - 1) } : null;
  const after = nextStart("ascending", b);
  if (juzA && juzB && (!before || juzForPosition(before) !== juzA) && (!after || juzForPosition(after) !== juzB)) {
    return juzA === juzB ? `الجزء ${juzA}` : `الأجزاء ${juzA}–${juzB}`;
  }
  return a.surah === b.surah ? quranRangeText(a, b) : `من سورة ${surahName(a.surah)} إلى سورة ${surahName(b.surah)}`;
}

/** إجمالي فترة لكل طالب: الحضور والغياب، والحفظ والمراجعة، والأجزاء، والسرد والاختبارات. */
export function summarizePeriod(students: ReportStudent[], records: ReportRecord[], tests: ReportTest[], sards: ReportSard[] = [], plans: ReportPlan[] = []): { sessionDays: number; rows: StudentSummary[] } {
  const ids = new Set(students.map((s) => s.id));
  const sessionDays = new Set(records.filter((r) => ids.has(r.studentId)).map((r) => r.date)).size;
  const planBy = new Map(plans.map((p) => [p.studentId, p]));
  const rows = students.map((s) => {
    const mine = records.filter((r) => r.studentId === s.id).sort((a, b) => a.date.localeCompare(b.date));
    const recited = mine.filter((r) => attends(r.attendance));
    const ranges = recited.flatMap((r) => {
      const from = pos(r.fromSurah, r.fromAyah), to = pos(r.toSurah, r.toAyah);
      return from && to ? [{ from, to }] : [];
    });
    const reviewSet = new Set<number>();
    for (const r of recited) {
      const from = pos(r.reviewFromSurah, r.reviewFromAyah), to = pos(r.reviewToSurah, r.reviewToAyah);
      const dir = from && to ? rangeDirection(s.direction, from, to) : null;
      if (dir) for (const p of pagesOfRange(dir, from!, to!)) reviewSet.add(p);
    }
    const valid = ranges.filter((r) => isValidRange(s.direction, r.from, r.to));
    let juzDone = 0, juzTotal = 0;
    if (valid.length) {
      const start = valid.reduce((m, r) => (orderKey(s.direction, r.from) < orderKey(s.direction, m) ? r.from : m), valid[0].from);
      const end = valid.reduce((m, r) => furthest(s.direction, m, r.to), valid[0].to);
      const before = prevInPath(s.direction, start);
      juzTotal = completedJuz(s.direction, end);
      juzDone = Math.max(0, juzTotal - (before ? completedJuz(s.direction, before) : 0));
    }
    const count = (a: string) => mine.filter((r) => r.attendance === a).length;
    const notMemorized = count("not_memorized");
    return {
      studentId: s.id, name: shortName(s.name), attended: recited.length + notMemorized, notMemorized, absent: count("absent"), excused: count("excused"),
      hifzPages: countUniquePages(s.direction, ranges), reviewPages: reviewSet.size,
      hifzRanges: hifzSegments(s.direction, ranges).map((r) => quranRangeText(r.from, r.to)),
      planPages: planBy.get(s.id)?.memorizePages ?? 0, reviewPlanPages: planBy.get(s.id)?.reviewPages ?? 0,
      juzDone, juzTotal,
      tests: tests.filter((t) => t.studentId === s.id).sort((a, b) => a.date.localeCompare(b.date)),
      sards: sards.filter((x) => x.studentId === s.id).sort((a, b) => a.date.localeCompare(b.date))
    };
  });
  return { sessionDays, rows };
}

export function pagesAr(n: number): string {
  if (n === 0) return "لا يوجد";
  if (n === 1) return "صفحة واحدة";
  if (n === 2) return "صفحتان";
  return n <= 10 ? `${n} صفحات` : `${n} صفحة`;
}
const daysAr = (n: number) => (n === 1 ? "يوم واحد" : n === 2 ? "يومان" : n <= 10 ? `${n} أيام` : `${n} يوماً`);
const partsAr = (n: number) => (n === 1 ? "جزءاً واحداً" : n === 2 ? "جزأين" : n <= 10 ? `${n} أجزاء` : `${n} جزءاً`);

export interface PeriodReport {
  title: string; heading: string;
  /** يصف نسبة الخطة: «من الخطة» للشهري و«من خطة الشهر» للأسبوعي */
  planLabel: string;
  students: ReportStudent[]; records: ReportRecord[]; tests: ReportTest[]; sards?: ReportSard[]; plans?: ReportPlan[];
  withDua: boolean;
}

/** التقرير الأسبوعي أو الشهري: المتميّزون، ثم لكل طالب حضوره وحفظه ومراجعته وأجزاؤه وسرده واختباراته. */
export function periodReportText(p: PeriodReport): string {
  const { sessionDays, rows } = summarizePeriod(p.students, p.records, p.tests, p.sards, p.plans);
  const out = [`*${p.title}*`, `🗓️ ${p.heading}`, `أيام التسميع: ${sessionDays}`];
  const topPages = Math.max(0, ...rows.map((r) => r.hifzPages));
  const stars: string[] = [];
  if (topPages > 0) stars.push(`🌟 *الأكثر حفظاً*: ${rows.filter((r) => r.hifzPages === topPages).map((r) => r.name).join(" — ")} (${pagesAr(topPages)})`);
  const committed = sessionDays ? rows.filter((r) => r.attended === sessionDays && !r.notMemorized) : [];
  if (committed.length) stars.push(`🌟 *الأكثر التزاماً* (حضر وسمّع كل الأيام): ${committed.map((r) => r.name).join(" — ")}`);
  if (stars.length) out.push("", ...stars);
  out.push("", DIVIDER);
  const percent = (pages: number, plan: number) => (plan > 0 ? ` (${planPercent(pages, plan)}% ${p.planLabel})` : "");
  for (const r of rows) {
    out.push("", `▪️ *${r.name}* — حضر ${r.attended} من ${sessionDays}`);
    out.push(`الحفظ: ${pagesAr(r.hifzPages)}${percent(r.hifzPages, r.planPages)}${r.hifzRanges.length ? ` — ${r.hifzRanges.join("، ")}` : ""}`);
    out.push(`المراجعة: ${pagesAr(r.reviewPages)}${percent(r.reviewPages, r.reviewPlanPages)}`);
    const away = [r.absent ? `غياب: ${daysAr(r.absent)}` : "", r.excused ? `بعذر: ${daysAr(r.excused)}` : ""].filter(Boolean);
    if (away.length) out.push(away.join(" · "));
    if (r.notMemorized) out.push(`⚠️ لم يسمّع: ${daysAr(r.notMemorized)}`);
    if (r.juzDone) out.push(`📗 أتمّ ${partsAr(r.juzDone)} (مجموع محفوظه: ${partsAr(r.juzTotal)})`);
    for (const x of r.sards) {
      out.push(`🎙️ سرد ${sardRangeText({ surah: x.fromSurah, ayah: x.fromAyah }, { surah: x.toSurah, ayah: x.toAyah })}${x.stage === "trial" ? " (تجريبي)" : ""} — الدرجة ${x.score}${x.band ? ` (${x.band})` : ""}`);
    }
    for (const t of r.tests) out.push(`📝 ${testText(t).replace(" 📝", "")}`);
  }
  if (p.withDua) out.push("", CLOSING_DUA);
  return out.join("\n");
}

const addDays = (iso: string, n: number): string => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const dm = (iso: string) => `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;

/** أسبوع الحلقة الذي يقع فيه التاريخ: من السبت إلى الجمعة (العنوان ينتهي بالخميس). */
export function weekOf(iso: string): { from: string; to: string; heading: string } {
  const [y, m, d] = iso.split("-").map(Number);
  const from = addDays(iso, -((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 1) % 7));
  const thursday = addDays(from, 5);
  return { from, to: addDays(from, 6), heading: `من السبت ${dm(from)} إلى الخميس ${dm(thursday)}/${thursday.slice(0, 4)}` };
}

export function monthOfDate(iso: string): { from: string; to: string; heading: string } {
  const [y, m] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, "0");
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, "0")}`, heading: `شهر ${m} / ${y}` };
}
