import { Hono } from "hono";
import { z } from "zod";
import {
  calcMonthlyQuality,
  calcTeacherCommitmentPct,
  circleDayStatus,
  detectCircleInactivity,
  scheduledDatesInRange,
  sortMonthlyCircles,
  summarizeRecorderSplit,
  type CircleDayStatus
} from "../../shared/circle-day";
import type { Direction } from "../../shared/constants";
import { countUniquePages, pagesOfRange, planPercent, rangeDirection } from "../../shared/quran";
import type { AppEnv } from "../env";
import { assertStageCircle, circleScope } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { DATE_RE, MONTH_RE, monthOf, todayHebron, weekdayNameAr } from "../lib/dates";
import { notifyMany } from "../lib/notify";
import { pushInBackground } from "../lib/push";
import { circleOnSql, lastDayOfMonth } from "../lib/transfers";
import { audit, fail, loadSettings, parseBody } from "../lib/util";

export const circleDayRoutes = new Hono<AppEnv>();

const REMINDER_KIND = "record_reminder";
/** لا يتكرر تنبيه الحلقة نفسها في اليوم نفسه قبل مضي هذه المدة (يمنع الضغط المزدوج وإزعاج المعلّم). */
const REMINDER_COOLDOWN_MS = 60 * 60 * 1000;

interface DayStats {
  recorded: number; present: number; late: number; absent: number; excused: number; notMemorized: number;
  hifzStudents: number; hifzPages: number; reviewStudents: number; reviewPages: number;
}
const ZERO: DayStats = { recorded: 0, present: 0, late: 0, absent: 0, excused: 0, notMemorized: 0, hifzStudents: 0, hifzPages: 0, reviewStudents: 0, reviewPages: 0 };
const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** متابعة سير الحلقات في يوم: الحضور والغياب وصفحات الحفظ وعدد من سُجّل حفظهم، لكل حلقة. */
circleDayRoutes.get("/", requireAuth("admin", "secretary", "stage_manager"), async (c) => {
  const auth = c.get("auth");
  const date = new URL(c.req.url).searchParams.get("date") || todayHebron();
  if (!DATE_RE.test(date)) fail(400, "التاريخ غير صالح");
  const scope = circleScope(c, "c");
  const db = c.env.DB;

  const [circlesQ, teachersQ, scheduleQ, cancelQ, studentsQ, statsQ, remindersQ] = await Promise.all([
    db.prepare(`SELECT c.id, c.name FROM circles c WHERE c.center_id = ? AND c.active = 1${scope.sql} ORDER BY c.name`)
      .bind(auth.centerId, ...scope.binds).all<{ id: string; name: string }>(),
    db.prepare(`SELECT ct.circle_id AS circleId, ct.kind, u.id, u.display_name AS name FROM circle_teachers ct
                  JOIN circles c ON c.id = ct.circle_id JOIN users u ON u.id = ct.teacher_id
                 WHERE c.center_id = ? AND u.active = 1 ORDER BY ct.kind DESC, u.display_name`)
      .bind(auth.centerId).all<{ circleId: string; kind: "primary" | "assistant"; id: string; name: string }>(),
    db.prepare("SELECT s.circle_id AS circleId, s.weekday FROM circle_schedule s JOIN circles c ON c.id = s.circle_id WHERE c.center_id = ?")
      .bind(auth.centerId).all<{ circleId: string; weekday: number }>(),
    db.prepare("SELECT circle_id AS circleId, reason FROM session_cancellations WHERE center_id = ? AND date = ?")
      .bind(auth.centerId, date).all<{ circleId: string; reason: string }>(),
    db.prepare(`SELECT ${circleOnSql("s")} AS circleId, COUNT(*) AS n FROM students s WHERE s.center_id = ? AND s.archived_at IS NULL GROUP BY 1`)
      .bind(date, auth.centerId).all<{ circleId: string | null; n: number }>(),
    db.prepare(
      `SELECT COALESCE(d.circle_id, ${circleOnSql("s")}) AS circleId,
              COUNT(*) AS recorded,
              SUM(d.attendance = 'present') AS present, SUM(d.attendance = 'late') AS late,
              SUM(d.attendance = 'absent') AS absent, SUM(d.attendance = 'excused') AS excused, SUM(d.attendance = 'not_memorized') AS notMemorized,
              SUM(CASE WHEN d.attendance IN ('present','late') AND d.from_surah IS NOT NULL THEN 1 ELSE 0 END) AS hifzStudents,
              SUM(CASE WHEN d.attendance IN ('present','late') AND d.from_surah IS NOT NULL THEN d.pages ELSE 0 END) AS hifzPages,
              SUM(CASE WHEN d.attendance IN ('present','late') AND d.review_from_surah IS NOT NULL THEN 1 ELSE 0 END) AS reviewStudents,
              SUM(CASE WHEN d.attendance IN ('present','late') AND d.review_from_surah IS NOT NULL THEN d.review_pages ELSE 0 END) AS reviewPages
         FROM daily_records d JOIN students s ON s.id = d.student_id
        WHERE d.center_id = ? AND d.date = ? GROUP BY 1`)
      .bind(date, auth.centerId, date).all<DayStats & { circleId: string | null }>(),
    db.prepare("SELECT source_id AS sourceId, MAX(created_at) AS at FROM notifications WHERE center_id = ? AND kind = ? AND source_id LIKE ? GROUP BY source_id")
      .bind(auth.centerId, REMINDER_KIND, `%:${date}`).all<{ sourceId: string; at: number }>()
  ]);

  const weekdaysBy = new Map<string, Set<number>>();
  for (const r of scheduleQ.results) (weekdaysBy.get(r.circleId) ?? weekdaysBy.set(r.circleId, new Set()).get(r.circleId)!).add(r.weekday);
  const cancelBy = new Map(cancelQ.results.map((r) => [r.circleId, r.reason]));
  const studentsBy = new Map(studentsQ.results.map((r) => [r.circleId ?? "", r.n]));
  const statsBy = new Map(statsQ.results.map((r) => [r.circleId ?? "", r]));
  const remindBy = new Map(remindersQ.results.map((r) => [r.sourceId.split(":")[0], r.at]));

  const circles = circlesQ.results.map((circle) => {
    const days = weekdaysBy.get(circle.id);
    const stats = { ...ZERO, ...(statsBy.get(circle.id) ?? {}) };
    const students = studentsBy.get(circle.id) ?? 0;
    const status = circleDayStatus({ cancelled: cancelBy.has(circle.id), scheduledDay: days ? days.has(weekdayOf(date)) : null, students, recorded: stats.recorded });
    return {
      id: circle.id, name: circle.name, status, students, cancelReason: cancelBy.get(circle.id) ?? null,
      noSchedule: !days,
      teachers: teachersQ.results.filter((t) => t.circleId === circle.id).map((t) => ({ id: t.id, name: t.name, kind: t.kind })),
      recorded: stats.recorded, present: stats.present, late: stats.late, absent: stats.absent, excused: stats.excused, notMemorized: stats.notMemorized,
      hifzStudents: stats.hifzStudents, hifzPages: stats.hifzPages, reviewStudents: stats.reviewStudents, reviewPages: stats.reviewPages,
      remindedAt: remindBy.get(circle.id) ?? null
    };
  });
  // ما يحتاج متابعة أولاً، ثم الأقل اكتمالاً، ثم الاسم
  const RANK: Record<CircleDayStatus, number> = { none: 0, partial: 1, complete: 2, empty: 3, off: 4, cancelled: 5 };
  circles.sort((a, b) => RANK[a.status] - RANK[b.status] || a.name.localeCompare(b.name, "ar"));

  const live = circles.filter((x) => x.status !== "cancelled" && x.status !== "off" && x.status !== "empty");
  const sum = (k: "students" | "recorded" | "present" | "late" | "absent" | "excused" | "notMemorized" | "hifzStudents" | "hifzPages" | "reviewStudents" | "reviewPages") =>
    circles.reduce((n, x) => n + x[k], 0);
  return c.json({
    date, weekday: weekdayNameAr(date), isToday: date === todayHebron(), circles,
    totals: {
      circles: circles.length, pending: live.filter((x) => x.status === "none" || x.status === "partial").length, complete: live.filter((x) => x.status === "complete").length,
      students: sum("students"), recorded: sum("recorded"), present: sum("present"), late: sum("late"), absent: sum("absent"), excused: sum("excused"), notMemorized: sum("notMemorized"),
      hifzStudents: sum("hifzStudents"), hifzPages: sum("hifzPages"), reviewStudents: sum("reviewStudents"), reviewPages: sum("reviewPages")
    }
  });
});

const remindSchema = z.object({
  circleId: z.string().min(1),
  date: z.string().regex(DATE_RE, "التاريخ غير صالح"),
  note: z.string().trim().max(200).default("")
});

/** تنبيه معلّمي الحلقة إلى استكمال تسجيل متابعة يوم معيّن. */
circleDayRoutes.post("/remind", requireAuth("admin", "secretary", "stage_manager"), async (c) => {
  const auth = c.get("auth");
  const b = await parseBody(c, remindSchema);
  if (b.date > todayHebron()) fail(400, "لا يُرسَل تنبيه عن يوم لم يأتِ بعد");
  const circle = await c.env.DB.prepare("SELECT id, name FROM circles WHERE id = ? AND center_id = ?").bind(b.circleId, auth.centerId).first<{ id: string; name: string }>();
  if (!circle) fail(404, "الحلقة غير موجودة");
  await assertStageCircle(c, circle.id);
  const cancelled = await c.env.DB.prepare("SELECT 1 FROM session_cancellations WHERE center_id = ? AND circle_id = ? AND date = ?").bind(auth.centerId, circle.id, b.date).first();
  if (cancelled) fail(409, "حصة هذا اليوم ملغاة؛ لا يلزم تسجيل");

  const [{ n: students }, { n: recorded }] = await Promise.all([
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM students s WHERE s.center_id = ? AND s.archived_at IS NULL AND ${circleOnSql("s")} = ?`)
      .bind(auth.centerId, b.date, circle.id).first<{ n: number }>().then((r) => r ?? { n: 0 }),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM daily_records d JOIN students s ON s.id = d.student_id
                       WHERE d.center_id = ? AND d.date = ? AND COALESCE(d.circle_id, ${circleOnSql("s")}) = ?`)
      .bind(auth.centerId, b.date, b.date, circle.id).first<{ n: number }>().then((r) => r ?? { n: 0 })
  ]);
  if (students === 0) fail(409, "لا يوجد طلاب في هذه الحلقة");
  if (recorded >= students) fail(409, "سُجّلت متابعة جميع طلاب الحلقة في هذا اليوم");
  const { results: days } = await c.env.DB.prepare("SELECT weekday FROM circle_schedule WHERE circle_id = ?").bind(circle.id).all<{ weekday: number }>();
  if (days.length && recorded === 0 && !days.some((d) => d.weekday === weekdayOf(b.date))) fail(409, "لا حصة لهذه الحلقة في هذا اليوم حسب جدولها");

  const { results: teachers } = await c.env.DB.prepare(
    "SELECT u.id FROM circle_teachers ct JOIN users u ON u.id = ct.teacher_id WHERE ct.circle_id = ? AND u.active = 1"
  ).bind(circle.id).all<{ id: string }>();
  if (!teachers.length) fail(409, "لا يوجد معلّم فعّال في هذه الحلقة لتنبيهه");

  const sourceId = `${circle.id}:${b.date}`;
  const last = await c.env.DB.prepare("SELECT MAX(created_at) AS at FROM notifications WHERE center_id = ? AND kind = ? AND source_id = ?")
    .bind(auth.centerId, REMINDER_KIND, sourceId).first<{ at: number | null }>();
  if (last?.at && Date.now() - last.at < REMINDER_COOLDOWN_MS) fail(409, "أُرسل تنبيه لمعلّمي هذه الحلقة قبل قليل؛ انتظر ساعة قبل إعادته");

  const title = `استكمال متابعة ${circle.name}`;
  const progress = students > 0 ? `سُجّل ${recorded} من ${students} طالب` : "لم تُسجَّل متابعة";
  const body = `${progress} ليوم ${weekdayNameAr(b.date)} ${b.date}. يرجى استكمال التسجيل.${b.note ? `\n${b.note}` : ""}`;
  const link = `/app/daily?circle=${circle.id}&date=${b.date}`;
  const uids = teachers.map((t) => t.id);
  await notifyMany(c.env.DB, uids, { centerId: auth.centerId, kind: REMINDER_KIND, title, body, link, sourceId });
  await pushInBackground(c, auth.centerId, uids, { title, body, link });
  await audit(c.env.DB, { centerId: auth.centerId, userId: auth.userId, action: "create", entity: "record_reminder", entityId: circle.id, details: `${circle.name} ${b.date}: ${recorded}/${students}` });
  return c.json({ ok: true, notified: uids.length });
});

/* ============================ إنجازات الشهر ============================ */

interface MonthlyDailyRow {
  studentId: string;
  date: string;
  attendance: string;
  recordedBy: string | null;
  circleId: string | null;
  fromSurah: number | null;
  fromAyah: number | null;
  toSurah: number | null;
  toAyah: number | null;
  reviewFromSurah: number | null;
  reviewFromAyah: number | null;
  reviewToSurah: number | null;
  reviewToAyah: number | null;
}

/** متابعة المدير لإنجازات المحفّظين والحلقات في شهر معيّن: الالتزام والانقطاع والحفظ والمراجعة والجودة والاختبارات والسرد. */
circleDayRoutes.get("/monthly", requireAuth("admin", "secretary", "stage_manager"), async (c) => {
  const auth = c.get("auth");
  const today = todayHebron();
  const currentMonth = monthOf(today);
  const month = new URL(c.req.url).searchParams.get("month") || currentMonth;
  if (!MONTH_RE.test(month)) fail(400, "الشهر غير صالح");
  if (month > currentMonth) fail(400, "لا يمكن عرض إنجازات شهر لم يبدأ بعد");

  const isCurrentMonth = month === currentMonth;
  const monthStart = `${month}-01`;
  const effectiveEnd = isCurrentMonth ? today : lastDayOfMonth(month);
  const scope = circleScope(c, "c");
  const db = c.env.DB;
  const recordCircleExpr = `COALESCE(d.circle_id, ${circleOnSql("s", "d.date")})`;
  const testDateExpr = "COALESCE(t.test_date, date(t.created_at / 1000, 'unixepoch'))";

  const [
    settings,
    circlesQ,
    teachersQ,
    scheduleQ,
    cancelQ,
    studentsQ,
    plansQ,
    savedQ,
    dailyQ,
    lastRecQ,
    testsQ,
    sardQ
  ] = await Promise.all([
    loadSettings(db, auth.centerId),
    db.prepare(`SELECT c.id, c.name FROM circles c WHERE c.center_id = ? AND c.active = 1${scope.sql} ORDER BY c.name`)
      .bind(auth.centerId, ...scope.binds).all<{ id: string; name: string }>(),
    db.prepare(
      `SELECT ct.circle_id AS circleId, ct.kind, u.id, u.display_name AS name, u.active
         FROM circle_teachers ct JOIN circles c ON c.id = ct.circle_id JOIN users u ON u.id = ct.teacher_id
        WHERE c.center_id = ? ORDER BY ct.kind DESC, u.display_name`
    ).bind(auth.centerId).all<{ circleId: string; kind: "primary" | "assistant"; id: string; name: string; active: number }>(),
    db.prepare("SELECT s.circle_id AS circleId, s.weekday FROM circle_schedule s JOIN circles c ON c.id = s.circle_id WHERE c.center_id = ?")
      .bind(auth.centerId).all<{ circleId: string; weekday: number }>(),
    db.prepare("SELECT circle_id AS circleId, date FROM session_cancellations WHERE center_id = ? AND date BETWEEN ? AND ?")
      .bind(auth.centerId, monthStart, effectiveEnd).all<{ circleId: string; date: string }>(),
    db.prepare(
      `SELECT s.id, s.direction, s.monthly_plan_pages AS monthlyPlanPages, ${circleOnSql("s")} AS circleId
         FROM students s WHERE s.center_id = ? AND s.archived_at IS NULL`
    ).bind(effectiveEnd, auth.centerId).all<{ id: string; direction: Direction; monthlyPlanPages: number; circleId: string | null }>(),
    db.prepare("SELECT student_id AS studentId, memorize_pages AS memorizePages, review_pages AS reviewPages FROM student_monthly_plans WHERE center_id = ? AND month = ?")
      .bind(auth.centerId, month).all<{ studentId: string; memorizePages: number; reviewPages: number }>(),
    db.prepare("SELECT student_id AS studentId, pages, plan_pages AS planPages, review_pages AS reviewPages, review_plan_pages AS reviewPlanPages FROM monthly_reports WHERE center_id = ? AND month = ?")
      .bind(auth.centerId, month).all<{ studentId: string; pages: number; planPages: number; reviewPages: number; reviewPlanPages: number }>(),
    db.prepare(
      `SELECT d.student_id AS studentId, d.date, d.attendance, d.recorded_by AS recordedBy, ${recordCircleExpr} AS circleId,
              d.from_surah AS fromSurah, d.from_ayah AS fromAyah, d.to_surah AS toSurah, d.to_ayah AS toAyah,
              d.review_from_surah AS reviewFromSurah, d.review_from_ayah AS reviewFromAyah,
              d.review_to_surah AS reviewToSurah, d.review_to_ayah AS reviewToAyah
         FROM daily_records d JOIN students s ON s.id = d.student_id
        WHERE d.center_id = ? AND d.date BETWEEN ? AND ?`
    ).bind(auth.centerId, monthStart, effectiveEnd).all<MonthlyDailyRow>(),
    db.prepare(
      `SELECT ${recordCircleExpr} AS circleId,
              MAX(d.date) AS lastAnyDate,
              MAX(CASE WHEN EXISTS (
                SELECT 1 FROM circle_teachers ct
                 WHERE ct.circle_id = ${recordCircleExpr} AND ct.teacher_id = d.recorded_by
              ) THEN d.date END) AS lastTeacherDate
         FROM daily_records d JOIN students s ON s.id = d.student_id
        WHERE d.center_id = ? AND d.date <= ?
        GROUP BY 1`
    ).bind(auth.centerId, effectiveEnd).all<{ circleId: string | null; lastAnyDate: string | null; lastTeacherDate: string | null }>(),
    db.prepare(
      `SELECT COALESCE(t.circle_id, ${circleOnSql("s", testDateExpr)}) AS circleId, t.kind,
              COUNT(*) AS total, SUM(CASE WHEN t.passed = 1 THEN 1 ELSE 0 END) AS passed
         FROM tests t JOIN students s ON s.id = t.student_id
        WHERE t.center_id = ? AND t.status = 'completed' AND ${testDateExpr} BETWEEN ? AND ?
        GROUP BY 1, 2`
    ).bind(auth.centerId, monthStart, effectiveEnd).all<{ circleId: string | null; kind: "official" | "trial"; total: number; passed: number }>(),
    db.prepare(
      `SELECT COALESCE(sr.circle_id, ${circleOnSql("s", "sr.date")}) AS circleId, COUNT(*) AS total
         FROM sard_records sr JOIN students s ON s.id = sr.student_id
        WHERE sr.center_id = ? AND sr.date BETWEEN ? AND ?
        GROUP BY 1`
    ).bind(auth.centerId, monthStart, effectiveEnd).all<{ circleId: string | null; total: number }>()
  ]);

  const teacherIdsBy = new Map<string, Set<string>>();
  const activeTeachersBy = new Map<string, Array<{ id: string; name: string; kind: "primary" | "assistant" }>>();
  for (const t of teachersQ.results) {
    (teacherIdsBy.get(t.circleId) ?? teacherIdsBy.set(t.circleId, new Set()).get(t.circleId)!).add(t.id);
    if (t.active === 1) {
      (activeTeachersBy.get(t.circleId) ?? activeTeachersBy.set(t.circleId, []).get(t.circleId)!).push({ id: t.id, name: t.name, kind: t.kind });
    }
  }

  const weekdaysBy = new Map<string, Set<number>>();
  for (const r of scheduleQ.results) (weekdaysBy.get(r.circleId) ?? weekdaysBy.set(r.circleId, new Set()).get(r.circleId)!).add(r.weekday);

  const cancelsBy = new Map<string, Set<string>>();
  for (const r of cancelQ.results) (cancelsBy.get(r.circleId) ?? cancelsBy.set(r.circleId, new Set()).get(r.circleId)!).add(r.date);

  const studentsByCircle = new Map<string, Array<{ id: string; direction: Direction; monthlyPlanPages: number }>>();
  for (const s of studentsQ.results) {
    if (!s.circleId) continue;
    (studentsByCircle.get(s.circleId) ?? studentsByCircle.set(s.circleId, []).get(s.circleId)!).push(s);
  }

  const planBy = new Map(plansQ.results.map((r) => [r.studentId, r]));
  const savedBy = new Map(savedQ.results.map((r) => [r.studentId, r]));

  const dailyByCircle = new Map<string, MonthlyDailyRow[]>();
  const dailyByStudent = new Map<string, MonthlyDailyRow[]>();
  for (const d of dailyQ.results) {
    if (d.circleId) (dailyByCircle.get(d.circleId) ?? dailyByCircle.set(d.circleId, []).get(d.circleId)!).push(d);
    (dailyByStudent.get(d.studentId) ?? dailyByStudent.set(d.studentId, []).get(d.studentId)!).push(d);
  }

  const lastRecBy = new Map(lastRecQ.results.filter((r) => r.circleId).map((r) => [r.circleId!, r]));

  const testsBy = new Map<string, { official: { total: number; passed: number }; trial: { total: number; passed: number } }>();
  for (const t of testsQ.results) {
    if (!t.circleId) continue;
    const entry = testsBy.get(t.circleId) ?? { official: { total: 0, passed: 0 }, trial: { total: 0, passed: 0 } };
    entry[t.kind] = { total: t.total, passed: t.passed ?? 0 };
    testsBy.set(t.circleId, entry);
  }

  const sardBy = new Map(sardQ.results.filter((r) => r.circleId).map((r) => [r.circleId!, r.total]));

  const totAtt = { present: 0, late: 0, absent: 0, excused: 0, notMemorized: 0 };

  const circles = circlesQ.results.map((circle) => {
    const teacherIds = teacherIdsBy.get(circle.id) ?? new Set<string>();
    const teachers = activeTeachersBy.get(circle.id) ?? [];
    const weekdays = weekdaysBy.get(circle.id) ?? new Set<number>();
    const hasSchedule = weekdays.size > 0;
    const cancellations = cancelsBy.get(circle.id) ?? new Set<string>();
    const circleStudents = studentsByCircle.get(circle.id) ?? [];
    const circleDaily = dailyByCircle.get(circle.id) ?? [];
    const lastRec = lastRecBy.get(circle.id);
    const lastTeacherDate = lastRec?.lastTeacherDate ?? null;
    const lastAnyDate = lastRec?.lastAnyDate ?? null;

    const scheduledSessions = hasSchedule ? scheduledDatesInRange(monthStart, effectiveEnd, weekdays, cancellations).length : 0;
    const split = summarizeRecorderSplit(circleDaily, teacherIds);
    const teacherCommitmentPct = calcTeacherCommitmentPct(split.teacherSessions, scheduledSessions, hasSchedule);
    const inactivity = detectCircleInactivity({
      isCurrentMonth, month, today, students: circleStudents.length, weekdays, cancellations, lastTeacherDate,
      alertNoReciteDays: settings.alertNoReciteDays
    });

    // حساب صفحات الحفظ والمراجعة والخطط بنفس منطق buildReportRows في worker/routes/reports.ts
    let hifzPages = 0;
    let hifzPlanPages = 0;
    let reviewPages = 0;
    let reviewPlanPages = 0;
    for (const s of circleStudents) {
      const sv = savedBy.get(s.id);
      if (sv) {
        hifzPages += sv.pages;
        hifzPlanPages += sv.planPages;
        reviewPages += sv.reviewPages;
        reviewPlanPages += sv.reviewPlanPages;
        continue;
      }
      const mine = dailyByStudent.get(s.id) ?? [];
      const hifzRanges = mine
        .filter((d) => d.attendance !== "absent" && d.fromSurah && d.toSurah)
        .map((d) => ({ from: { surah: d.fromSurah!, ayah: d.fromAyah! }, to: { surah: d.toSurah!, ayah: d.toAyah! } }));
      hifzPages += countUniquePages(s.direction, hifzRanges);
      hifzPlanPages += planBy.get(s.id)?.memorizePages ?? (month < "2026-09" ? s.monthlyPlanPages : 0);

      const reviewSet = new Set<number>();
      for (const d of mine) {
        if (d.attendance !== "absent" && d.attendance !== "excused" && d.reviewFromSurah && d.reviewToSurah) {
          const f = { surah: d.reviewFromSurah, ayah: d.reviewFromAyah! };
          const t = { surah: d.reviewToSurah, ayah: d.reviewToAyah! };
          const dir = rangeDirection(s.direction, f, t);
          if (dir) for (const p of pagesOfRange(dir, f, t)) reviewSet.add(p);
        }
      }
      reviewPages += reviewSet.size;
      reviewPlanPages += planBy.get(s.id)?.reviewPages ?? 0;
    }

    let present = 0;
    let late = 0;
    let absent = 0;
    let excused = 0;
    let notMemorized = 0;
    for (const d of circleDaily) {
      if (d.attendance === "present") present++;
      else if (d.attendance === "late") late++;
      else if (d.attendance === "absent") absent++;
      else if (d.attendance === "excused") excused++;
      else if (d.attendance === "not_memorized") notMemorized++;
    }
    totAtt.present += present;
    totAtt.late += late;
    totAtt.absent += absent;
    totAtt.excused += excused;
    totAtt.notMemorized += notMemorized;

    const quality = calcMonthlyQuality({ present, late, absent, excused, notMemorized });
    const tests = testsBy.get(circle.id) ?? { official: { total: 0, passed: 0 }, trial: { total: 0, passed: 0 } };
    const sards = sardBy.get(circle.id) ?? 0;

    return {
      id: circle.id,
      name: circle.name,
      teachers,
      students: circleStudents.length,
      hasSchedule,
      scheduledSessions,
      teacherSessions: split.teacherSessions,
      adminOnlySessions: split.adminOnlySessions,
      recordedSessions: split.recordedSessions,
      teacherRecords: split.teacherRecords,
      adminRecords: split.adminRecords,
      teacherCommitmentPct,
      lastTeacherDate,
      lastAnyDate,
      inactive: inactivity.inactive,
      missedSessions: inactivity.missedSessions,
      daysSinceLastTeacher: inactivity.daysSinceLastTeacher,
      hifzPages,
      avgHifzPerStudent: circleStudents.length > 0 ? Math.round((hifzPages / circleStudents.length) * 10) / 10 : 0,
      hifzPlanPages,
      planPct: hifzPlanPages > 0 ? planPercent(hifzPages, hifzPlanPages) : null,
      reviewPages,
      reviewPlanPages,
      reviewPlanPct: reviewPlanPages > 0 ? planPercent(reviewPages, reviewPlanPages) : null,
      present,
      late,
      absent,
      excused,
      notMemorized,
      totalRecords: quality.totalRecords,
      attendancePct: quality.attendancePct,
      absencePct: quality.absencePct,
      notMemorizedPct: quality.notMemorizedPct,
      officialTests: tests.official,
      trialTests: tests.trial,
      sards
    };
  });

  const sorted = sortMonthlyCircles(circles, "commitment");

  const commitmentVals = sorted.map((x) => x.teacherCommitmentPct).filter((v): v is number => v !== null);
  const totalHifzPages = sorted.reduce((n, x) => n + x.hifzPages, 0);
  const totalHifzPlanPages = sorted.reduce((n, x) => n + x.hifzPlanPages, 0);
  const totalReviewPages = sorted.reduce((n, x) => n + x.reviewPages, 0);
  const totalReviewPlanPages = sorted.reduce((n, x) => n + x.reviewPlanPages, 0);
  const totalQuality = calcMonthlyQuality(totAtt);
  const officialTotal = sorted.reduce((n, x) => n + x.officialTests.total, 0);
  const officialPassed = sorted.reduce((n, x) => n + x.officialTests.passed, 0);
  const trialTotal = sorted.reduce((n, x) => n + x.trialTests.total, 0);
  const trialPassed = sorted.reduce((n, x) => n + x.trialTests.passed, 0);

  return c.json({
    month,
    isCurrentMonth,
    effectiveEnd,
    alertNoReciteDays: settings.alertNoReciteDays,
    circles: sorted,
    totals: {
      circles: sorted.length,
      students: sorted.reduce((n, x) => n + x.students, 0),
      inactiveCircles: sorted.filter((x) => x.inactive).length,
      hifzPages: totalHifzPages,
      hifzPlanPages: totalHifzPlanPages,
      planPct: totalHifzPlanPages > 0 ? planPercent(totalHifzPages, totalHifzPlanPages) : null,
      reviewPages: totalReviewPages,
      reviewPlanPages: totalReviewPlanPages,
      reviewPlanPct: totalReviewPlanPages > 0 ? planPercent(totalReviewPages, totalReviewPlanPages) : null,
      avgTeacherCommitmentPct: commitmentVals.length ? Math.round(commitmentVals.reduce((a, b) => a + b, 0) / commitmentVals.length) : null,
      attendancePct: totalQuality.attendancePct,
      absencePct: totalQuality.absencePct,
      testsTotal: officialTotal + trialTotal,
      testsPassed: officialPassed + trialPassed,
      officialTests: { total: officialTotal, passed: officialPassed },
      trialTests: { total: trialTotal, passed: trialPassed },
      sards: sorted.reduce((n, x) => n + x.sards, 0)
    }
  });
});
