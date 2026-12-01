// متابعة الحلقات (يومي وشهري): حالة الحلقة والالتزام والانقطاع ومقاييس الجودة والترتيب. دوال نقية بلا قاعدة بيانات.

export type CircleDayStatus = "cancelled" | "off" | "empty" | "none" | "partial" | "complete";

export function circleDayStatus(i: { cancelled: boolean; scheduledDay: boolean | null; students: number; recorded: number }): CircleDayStatus {
  if (i.cancelled) return "cancelled";
  // يوم خارج جدول الحلقة بلا أي تسجيل ليس تقصيراً؛ وإن سُجّلت فيه متابعة فهو حصة إضافية تُعدّ عادية
  if (i.scheduledDay === false && i.recorded === 0) return "off";
  if (i.students === 0 && i.recorded === 0) return "empty";
  if (i.recorded === 0) return "none";
  return i.recorded < i.students ? "partial" : "complete";
}

/** الحالات التي يصحّ فيها تنبيه المعلّم: لم يُسجَّل شيء أو سُجّل بعض الطلاب فقط. */
export const needsReminder = (status: CircleDayStatus): boolean => status === "none" || status === "partial";

/* ============================ إنجازات الشهر ============================ */

const DAY_MS = 86_400_000;
const utcMs = (iso: string): number => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));

export function shiftIsoDate(iso: string, deltaDays: number): string {
  return new Date(utcMs(iso) + deltaDays * DAY_MS).toISOString().slice(0, 10);
}

export function diffIsoDays(from: string, to: string): number {
  return Math.round((utcMs(to) - utcMs(from)) / DAY_MS);
}

/**
 * تواريخ الحصص المجدولة داخل النطاق [fromDate, toDate] بعد استبعاد الإلغاءات.
 * أيام الأسبوع: 0=الأحد .. 6=السبت (مطابق لـ circle_schedule.weekday).
 */
export function scheduledDatesInRange(
  fromDate: string,
  toDate: string,
  weekdays: Iterable<number>,
  cancellations: Iterable<string> = []
): string[] {
  const daySet = new Set(weekdays);
  if (!daySet.size || fromDate > toDate) return [];
  const cancelSet = new Set(cancellations);
  const out: string[] = [];
  const end = utcMs(toDate);
  for (let t = utcMs(fromDate); t <= end; t += DAY_MS) {
    const d = new Date(t);
    const iso = d.toISOString().slice(0, 10);
    if (daySet.has(d.getUTCDay()) && !cancelSet.has(iso)) out.push(iso);
  }
  return out;
}

export interface RecorderSplit {
  teacherSessions: number;
  adminOnlySessions: number;
  recordedSessions: number;
  teacherRecords: number;
  adminRecords: number;
}

/**
 * يفصل السجلات والحصص بين محفّظي الحلقة (الأساسي والمساعد في circle_teachers) والإدارة.
 * اليوم يُحتسب حصة للمحفّظ إذا كان ≥ 50% من سجلاته بيد محفّظي الحلقة، وإلا فهو حصة مسجَّلة من الإدارة.
 */
export function summarizeRecorderSplit(
  records: ReadonlyArray<{ date: string; recordedBy: string | null }>,
  teacherIds: ReadonlySet<string>
): RecorderSplit {
  const byDate = new Map<string, { total: number; teacher: number }>();
  let teacherRecords = 0;
  let adminRecords = 0;
  for (const r of records) {
    const isTeacher = r.recordedBy !== null && teacherIds.has(r.recordedBy);
    if (isTeacher) teacherRecords++;
    else adminRecords++;
    const cur = byDate.get(r.date) ?? { total: 0, teacher: 0 };
    cur.total++;
    if (isTeacher) cur.teacher++;
    byDate.set(r.date, cur);
  }
  let teacherSessions = 0;
  let adminOnlySessions = 0;
  for (const day of byDate.values()) {
    if (day.teacher * 2 >= day.total) teacherSessions++;
    else adminOnlySessions++;
  }
  return {
    teacherSessions,
    adminOnlySessions,
    recordedSessions: teacherSessions + adminOnlySessions,
    teacherRecords,
    adminRecords
  };
}

/** نسبة التزام المحفّظ بالجدول (حتى 100%). null إن لم يكن للحلقة جدول أو لم تَمرّ حصص مجدولة بعد. */
export function calcTeacherCommitmentPct(teacherSessions: number, scheduledSessions: number, hasSchedule: boolean): number | null {
  if (!hasSchedule || scheduledSessions <= 0) return null;
  return Math.min(100, Math.round((teacherSessions / scheduledSessions) * 100));
}

export interface InactivityInput {
  isCurrentMonth: boolean;
  month: string;
  today: string;
  students: number;
  weekdays: Iterable<number>;
  cancellations: Iterable<string>;
  lastTeacherDate: string | null;
  alertNoReciteDays: number;
}

export interface InactivityResult {
  inactive: boolean;
  missedSessions: number;
  daysSinceLastTeacher: number | null;
}

/**
 * كشف انقطاع المحفّظ في الشهر الجاري فقط (حتى أمس):
 * - للحلقة ذات الجدول: 2 حصة مجدولة غير ملغاة متتالية بعد آخر تسجيل للمحفّظ.
 * - للحلقة بلا جدول: مرور alertNoReciteDays يوماً (الافتراضي 7) بلا تسجيل من المحفّظ.
 */
export function detectCircleInactivity(i: InactivityInput): InactivityResult {
  const daysSinceLastTeacher = i.lastTeacherDate ? Math.max(0, diffIsoDays(i.lastTeacherDate, i.today)) : null;
  if (!i.isCurrentMonth || i.students <= 0) {
    return { inactive: false, missedSessions: 0, daysSinceLastTeacher };
  }
  const daySet = new Set(i.weekdays);
  const monthStart = `${i.month}-01`;
  const yesterday = shiftIsoDate(i.today, -1);
  if (daySet.size > 0) {
    const from = i.lastTeacherDate && i.lastTeacherDate >= monthStart ? shiftIsoDate(i.lastTeacherDate, 1) : monthStart;
    const missedSessions = scheduledDatesInRange(from, yesterday, daySet, i.cancellations).length;
    return { inactive: missedSessions >= 2, missedSessions, daysSinceLastTeacher };
  }
  const elapsed = daysSinceLastTeacher ?? Math.max(0, diffIsoDays(monthStart, i.today));
  return { inactive: elapsed >= i.alertNoReciteDays, missedSessions: 0, daysSinceLastTeacher };
}

export interface MonthlyQuality {
  totalRecords: number;
  attended: number;
  attendancePct: number | null;
  absencePct: number | null;
  notMemorizedPct: number | null;
}

/**
 * مقاييس جودة الشهر:
 * - الحضور يشمل (present + late + not_memorized).
 * - الغياب = absent / totalRecords (دون بعذر).
 * - مش حافظ = not_memorized / attended.
 */
export function calcMonthlyQuality(a: { present: number; late: number; absent: number; excused: number; notMemorized: number }): MonthlyQuality {
  const attended = a.present + a.late + a.notMemorized;
  const totalRecords = attended + a.absent + a.excused;
  return {
    totalRecords,
    attended,
    attendancePct: totalRecords > 0 ? Math.round((attended / totalRecords) * 100) : null,
    absencePct: totalRecords > 0 ? Math.round((a.absent / totalRecords) * 100) : null,
    notMemorizedPct: attended > 0 ? Math.round((a.notMemorized / attended) * 100) : null
  };
}

export type MonthlySortKey = "commitment" | "hifz" | "attendance" | "plan";

export interface SortableMonthlyCircle {
  name: string;
  students: number;
  inactive: boolean;
  teacherCommitmentPct: number | null;
  hifzPages: number;
  attendancePct: number | null;
  planPct: number | null;
}

/** ترتيب حلقات الشهر: الافتراضي الأقل التزاماً/المتوقفة أولاً (أسلوب الأولوية للمتابعة). */
export function sortMonthlyCircles<T extends SortableMonthlyCircle>(circles: readonly T[], sort: MonthlySortKey = "commitment"): T[] {
  const list = [...circles];
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, "ar");
  if (sort === "hifz") return list.sort((a, b) => b.hifzPages - a.hifzPages || byName(a, b));
  if (sort === "attendance") return list.sort((a, b) => (b.attendancePct ?? -1) - (a.attendancePct ?? -1) || byName(a, b));
  if (sort === "plan") return list.sort((a, b) => (b.planPct ?? -1) - (a.planPct ?? -1) || byName(a, b));
  return list.sort((a, b) => {
    const emptyA = a.students === 0 ? 1 : 0;
    const emptyB = b.students === 0 ? 1 : 0;
    if (emptyA !== emptyB) return emptyA - emptyB;
    if (a.inactive !== b.inactive) return a.inactive ? -1 : 1;
    const ca = a.teacherCommitmentPct ?? 101;
    const cb = b.teacherCommitmentPct ?? 101;
    if (ca !== cb) return ca - cb;
    return byName(a, b);
  });
}
