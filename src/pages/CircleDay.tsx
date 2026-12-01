import { useMemo, useRef } from "react";
import { Link } from "react-router-dom";
import { needsReminder, sortMonthlyCircles, type CircleDayStatus, type MonthlySortKey } from "@shared/circle-day";
import { useAction, useUi } from "../components/ui";
import { api } from "../lib/api";
import { fmtDay, monthIso, todayIso } from "../lib/format";
import { useFetch, useUrlState } from "../lib/hooks";
import { saveAsImage } from "../lib/image-export";
import { downloadXlsx } from "../lib/xlsx-write";

interface TeacherLite { id: string; name: string; kind: "primary" | "assistant" }

interface CircleRow {
  id: string; name: string; status: CircleDayStatus; students: number; cancelReason: string | null; noSchedule: boolean;
  teachers: TeacherLite[];
  recorded: number; present: number; late: number; absent: number; excused: number; notMemorized: number;
  hifzStudents: number; hifzPages: number; reviewStudents: number; reviewPages: number; remindedAt: number | null;
}
interface DayData {
  date: string; weekday: string; isToday: boolean; circles: CircleRow[];
  totals: { circles: number; pending: number; complete: number; students: number; recorded: number; present: number; late: number; absent: number; excused: number; notMemorized: number;
    hifzStudents: number; hifzPages: number; reviewStudents: number; reviewPages: number };
}

interface MonthlyCircleRow {
  id: string; name: string; teachers: TeacherLite[]; students: number;
  hasSchedule: boolean; scheduledSessions: number; teacherSessions: number; adminOnlySessions: number; recordedSessions: number;
  teacherRecords: number; adminRecords: number; teacherCommitmentPct: number | null;
  lastTeacherDate: string | null; lastAnyDate: string | null;
  inactive: boolean; missedSessions: number; daysSinceLastTeacher: number | null;
  hifzPages: number; avgHifzPerStudent: number; hifzPlanPages: number; planPct: number | null;
  reviewPages: number; reviewPlanPages: number; reviewPlanPct: number | null;
  present: number; late: number; absent: number; excused: number; notMemorized: number; totalRecords: number;
  attendancePct: number | null; absencePct: number | null; notMemorizedPct: number | null;
  officialTests: { total: number; passed: number }; trialTests: { total: number; passed: number }; sards: number;
}
interface MonthlyData {
  month: string; isCurrentMonth: boolean; effectiveEnd: string; alertNoReciteDays: number;
  circles: MonthlyCircleRow[];
  totals: {
    circles: number; students: number; inactiveCircles: number;
    hifzPages: number; hifzPlanPages: number; planPct: number | null;
    reviewPages: number; reviewPlanPages: number; reviewPlanPct: number | null;
    avgTeacherCommitmentPct: number | null; attendancePct: number | null; absencePct: number | null;
    testsTotal: number; testsPassed: number;
    officialTests: { total: number; passed: number }; trialTests: { total: number; passed: number }; sards: number;
  };
}

const STATUS: Record<CircleDayStatus, { label: string; chip: string }> = {
  none: { label: "لم يُسجَّل شيء", chip: "chip off" },
  partial: { label: "تسجيل جزئي", chip: "chip gold" },
  complete: { label: "مكتمل", chip: "chip" },
  empty: { label: "بلا طلاب", chip: "chip gold" },
  off: { label: "لا حصة اليوم", chip: "chip gold" },
  cancelled: { label: "حصة ملغاة", chip: "chip gold" }
};
const SORT_OPTIONS: ReadonlyArray<{ key: MonthlySortKey; label: string }> = [
  { key: "commitment", label: "الالتزام" },
  { key: "hifz", label: "الحفظ" },
  { key: "attendance", label: "الحضور" },
  { key: "plan", label: "الخطة" }
];
const clock = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { hour: "2-digit", minute: "2-digit" });
const monthFmt = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { month: "long", year: "numeric" });
const fmtMonth = (m: string) => (/^\d{4}-\d{2}$/.test(m) ? monthFmt.format(new Date(`${m}-15T12:00:00`)) : m);
const pctText = (v: number | null) => (v === null ? "—" : `${v}%`);

function Stat({ value, label, tone = "" }: { value: number | string; label: string; tone?: "" | "bad" }) {
  return (
    <div className="card" style={{ textAlign: "center", padding: "10px 6px", minWidth: 0 }}>
      <b style={{ fontSize: "1.3rem", color: tone === "bad" ? "var(--danger)" : undefined, fontVariantNumeric: "tabular-nums" }}>{value}</b>
      <div className="muted" style={{ fontSize: ".76rem" }}>{label}</div>
    </div>
  );
}

function commitmentChip(c: MonthlyCircleRow): { label: string; cls: string } {
  if (c.inactive) {
    const detail = c.missedSessions > 0 ? `${c.missedSessions} حصص` : (c.daysSinceLastTeacher !== null ? `${c.daysSinceLastTeacher} يوم` : "بلا تسجيل");
    return { label: `متوقفة · ${detail}`, cls: "chip off" };
  }
  if (c.teacherCommitmentPct === null) return { label: c.hasSchedule ? "لا حصص بعد" : "بلا جدول", cls: "chip gold" };
  if (c.teacherCommitmentPct >= 80) return { label: `التزام ${c.teacherCommitmentPct}%`, cls: "chip" };
  if (c.teacherCommitmentPct >= 50) return { label: `التزام ${c.teacherCommitmentPct}%`, cls: "chip gold" };
  return { label: `التزام ${c.teacherCommitmentPct}%`, cls: "chip off" };
}

/** متابعة سير الحلقات: تبويب يومي لتفقد التسجيل وتنبيه المحفّظ، وتبويب شهري لإنجازات المحفّظين والحلقات. */
export function CircleDay() {
  const [rawTab, setTab] = useUrlState("tab", "day");
  const tab = rawTab === "monthly" ? "monthly" : "day";
  const [date, setDate] = useUrlState("date", todayIso());
  const [month, setMonth] = useUrlState("month", monthIso());
  const [rawSort, setSort] = useUrlState("sort", "commitment");
  const sort: MonthlySortKey = SORT_OPTIONS.some((o) => o.key === rawSort) ? (rawSort as MonthlySortKey) : "commitment";

  const day = useFetch<DayData>(tab === "day" ? `/api/circle-day?date=${date}` : null);
  const monthly = useFetch<MonthlyData>(tab === "monthly" ? `/api/circle-day/monthly?month=${month}` : null);
  const { busy, run } = useAction();
  const { confirm, toast } = useUi();
  const captureRef = useRef<HTMLDivElement>(null);

  const dayData = day.data;
  const dt = dayData?.totals;
  const canRemind = date <= todayIso();

  const monthlyData = monthly.data;
  const mt = monthlyData?.totals;
  const sortedMonthly = useMemo(
    () => (monthlyData ? sortMonthlyCircles(monthlyData.circles, sort) : []),
    [monthlyData, sort]
  );

  const remind = async (circle: CircleRow) => {
    const names = circle.teachers.map((x) => x.name).join("، ");
    const ok = await confirm({
      title: `تنبيه معلّم ${circle.name}؟`,
      message: `سيصل إشعار إلى ${names || "معلّمي الحلقة"} لاستكمال تسجيل متابعة ${fmtDay(date)} (سُجّل ${circle.recorded} من ${circle.students}).`,
      confirmLabel: "إرسال التنبيه"
    });
    if (ok && await run(() => api("/api/circle-day/remind", { method: "POST", body: { circleId: circle.id, date } }), "أُرسل التنبيه")) void day.reload();
  };

  const exportExcel = () => {
    if (!monthlyData) return;
    downloadXlsx(
      `إنجازات-الحلقات-${monthlyData.month}`,
      [
        "الحلقة", "المحفّظون", "الطلاب", "التزام المحفّظ %", "حصص المحفّظ", "الحصص المجدولة",
        "حصص الإدارة", "سجلات الإدارة", "متوقفة", "آخر تسجيل للمحفّظ",
        "صفحات الحفظ", "متوسط/طالب", "خطة الحفظ", "إنجاز الحفظ %",
        "صفحات المراجعة", "خطة المراجعة", "إنجاز المراجعة %",
        "الحضور %", "الغياب %", "بعذر", "مش حافظ %",
        "اختبارات رسمية (ناجح/إجمالي)", "اختبارات تجريبية (ناجح/إجمالي)", "السرد"
      ],
      sortedMonthly.map((c) => [
        c.name,
        c.teachers.map((x) => x.name).join("، "),
        c.students,
        c.teacherCommitmentPct ?? "",
        c.teacherSessions,
        c.hasSchedule ? c.scheduledSessions : "",
        c.adminOnlySessions,
        c.adminRecords,
        c.inactive ? "نعم" : "لا",
        c.lastTeacherDate ?? "",
        c.hifzPages,
        c.avgHifzPerStudent,
        c.hifzPlanPages,
        c.planPct ?? "",
        c.reviewPages,
        c.reviewPlanPages,
        c.reviewPlanPct ?? "",
        c.attendancePct ?? "",
        c.absencePct ?? "",
        c.excused,
        c.notMemorizedPct ?? "",
        `${c.officialTests.passed}/${c.officialTests.total}`,
        `${c.trialTests.passed}/${c.trialTests.total}`,
        c.sards
      ]),
      "إنجازات الشهر"
    );
  };

  const exportImage = async () => {
    if (!captureRef.current || !monthlyData) return;
    await run(async () => {
      const mode = await saveAsImage(captureRef.current!, `إنجازات-الحلقات-${monthlyData.month}.png`);
      toast(mode === "shared" ? "تمت مشاركة الصورة" : "تم حفظ الصورة");
    });
  };

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>متابعة الحلقات</h1>
          <p>{tab === "day" ? fmtDay(date) : fmtMonth(month)}</p>
        </div>
      </div>

      <div className="tabs no-image" role="tablist" aria-label="عرض متابعة الحلقات">
        <button type="button" role="tab" aria-selected={tab === "day"} aria-pressed={tab === "day"} onClick={() => setTab("day")}>متابعة اليوم</button>
        <button type="button" role="tab" aria-selected={tab === "monthly"} aria-pressed={tab === "monthly"} onClick={() => setTab("monthly")}>إنجازات الشهر</button>
      </div>

      {tab === "day" ? (
        <>
          <div className="search-row">
            <input className="input" type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value || todayIso())} aria-label="التاريخ" />
            {date !== todayIso() && <button className="btn ghost small" type="button" onClick={() => setDate(todayIso())}>اليوم</button>}
          </div>
          {day.error && <div className="error-box">{day.error}</div>}
          {day.loading && !dayData && <p className="muted">جارٍ التحميل…</p>}

          {dt && (
            <>
              <div className="cm-kpis">
                <Stat value={`${dt.complete}/${dt.circles}`} label="حلقات مكتملة" />
                <Stat value={dt.pending} label="حلقات تحتاج متابعة" tone={dt.pending ? "bad" : ""} />
                <Stat value={`${dt.hifzStudents}/${dt.students}`} label="طلاب سُجّل حفظهم" />
                <Stat value={dt.hifzPages} label="صفحات الحفظ" />
                <Stat value={dt.present + dt.late} label="حضور" />
                <Stat value={dt.absent} label="غياب" tone={dt.absent ? "bad" : ""} />
                <Stat value={dt.excused} label="بعذر" />
                <Stat value={dt.notMemorized} label="مش حافظ" tone={dt.notMemorized ? "bad" : ""} />
                <Stat value={dt.reviewPages} label="صفحات المراجعة" />
              </div>

              <div className="list">
                {dayData.circles.map((c) => {
                  const pct = c.students ? Math.min(100, Math.round((c.recorded / c.students) * 100)) : 0;
                  const st = STATUS[c.status];
                  return (
                    <div className="card" key={c.id} style={{ display: "grid", gap: 6 }}>
                      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                        <b style={{ flex: 1, minWidth: 0 }}>{c.name}</b>
                        <span className={st.chip}>{st.label}</span>
                      </div>
                      <small className="muted">
                        {c.teachers.length ? `المحفّظ: ${c.teachers.map((x) => x.name).join("، ")}` : "بلا معلّم فعّال"}
                        {c.cancelReason ? ` · السبب: ${c.cancelReason}` : ""}
                        {c.noSchedule ? " · لم يُضبط جدول للحلقة" : ""}
                      </small>
                      {c.status !== "cancelled" && c.status !== "off" && c.status !== "empty" && (
                        <>
                          <div style={{ display: "flex", justifyContent: "space-between", fontSize: ".88rem" }}>
                            <span>سُجّل {c.recorded} من {c.students} طالب</span><b>{pct}%</b>
                          </div>
                          <div className="progress"><i style={{ width: `${pct}%` }} /></div>
                          <div className="muted" style={{ fontSize: ".85rem" }}>
                            حضور {c.present} · تأخر {c.late} · غياب {c.absent} · بعذر {c.excused}{c.notMemorized > 0 && <> · مش حافظ {c.notMemorized}</>}
                          </div>
                          <div style={{ fontSize: ".88rem" }}>
                            الحفظ: <b>{c.hifzStudents}</b> طالب · <b>{c.hifzPages}</b> صفحة
                            {c.reviewStudents > 0 && <span className="muted"> · مراجعة {c.reviewStudents} طالب ({c.reviewPages} صفحة)</span>}
                          </div>
                        </>
                      )}
                      <div className="actions" style={{ alignItems: "center" }}>
                        <Link className="btn ghost small" to={`/app/daily?circle=${c.id}&date=${date}`}>فتح التسميع</Link>
                        {needsReminder(c.status) && canRemind && c.teachers.length > 0 && (
                          <button className="btn small" type="button" disabled={busy} onClick={() => void remind(c)}>تنبيه المحفّظ</button>
                        )}
                        {c.remindedAt && <span className="chip gold">أُرسل تنبيه {clock.format(new Date(c.remindedAt))}</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
              {!dayData.circles.length && <div className="empty">لا توجد حلقات فعّالة ضمن نطاقك.</div>}
            </>
          )}
        </>
      ) : (
        <div ref={captureRef} className="cm-wrap">
          <div className="cm-controls no-image">
            <div className="search-row">
              <input className="input" type="month" value={month} max={monthIso()} onChange={(e) => setMonth(e.target.value || monthIso())} aria-label="الشهر" />
              {month !== monthIso() && <button className="btn ghost small" type="button" onClick={() => setMonth(monthIso())}>هذا الشهر</button>}
            </div>
            <div className="cm-toolbar">
              <div className="tabs cm-sort" role="group" aria-label="ترتيب الحلقات">
                {SORT_OPTIONS.map((o) => (
                  <button key={o.key} type="button" aria-pressed={sort === o.key} onClick={() => setSort(o.key)}>{o.label}</button>
                ))}
              </div>
              {monthlyData && sortedMonthly.length > 0 && (
                <div className="actions">
                  <button className="btn ghost small" type="button" onClick={exportExcel}>تصدير Excel</button>
                  <button className="btn ghost small" type="button" disabled={busy} onClick={() => void exportImage()}>حفظ كصورة</button>
                </div>
              )}
            </div>
          </div>

          {monthly.error && <div className="error-box">{monthly.error}</div>}
          {monthly.loading && !monthlyData && <p className="muted">جارٍ التحميل…</p>}

          {mt && (
            <>
              <div className="cm-kpis">
                <Stat value={mt.hifzPages} label="صفحات الحفظ" />
                <Stat value={mt.reviewPages} label="صفحات المراجعة" />
                <Stat value={pctText(mt.avgTeacherCommitmentPct)} label="التزام المحفّظين" />
                <Stat value={pctText(mt.planPct)} label="إنجاز الخطة" />
                <Stat value={pctText(mt.attendancePct)} label="نسبة الحضور" />
                <Stat value={mt.inactiveCircles} label="حلقات متوقفة" tone={mt.inactiveCircles ? "bad" : ""} />
                <Stat value={`${mt.testsPassed}/${mt.testsTotal}`} label="الاختبارات" />
                <Stat value={mt.sards} label="السرد" />
              </div>

              <div className="list">
                {sortedMonthly.map((c) => {
                  const chip = commitmentChip(c);
                  return (
                    <div className="card cm-card" key={c.id}>
                      <div className="cm-head">
                        <b className="cm-title">{c.name}</b>
                        <span className={chip.cls}>{chip.label}</span>
                      </div>

                      <small className="muted cm-meta">
                        {c.teachers.length ? `المحفّظ: ${c.teachers.map((x) => x.name).join("، ")}` : "بلا معلّم فعّال"}
                        {` · ${c.students} طالب`}
                        {` · آخر تسجيل للمحفّظ: ${c.lastTeacherDate ?? "لا يوجد"}`}
                      </small>

                      <div className="cm-commit">
                        <div className="cm-row-between">
                          <span>
                            التزام المحفّظ: <b>{c.teacherSessions}</b>
                            {c.hasSchedule ? ` من ${c.scheduledSessions} حصة` : " حصة"}
                          </span>
                          <b>{pctText(c.teacherCommitmentPct)}</b>
                        </div>
                        <div className="progress"><i style={{ width: `${c.teacherCommitmentPct ?? 0}%` }} /></div>
                        {(c.adminOnlySessions > 0 || c.adminRecords > 0) && (
                          <div className="cm-badges">
                            <span className="chip gold">
                              تسجيل إدارة: {c.adminOnlySessions} حصة ({c.adminRecords} سجل)
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="cm-metrics">
                        <div className="cm-metric">
                          <span className="muted">الحفظ</span>
                          <b>{c.hifzPages} صفحة</b>
                          <small className="muted">
                            متوسط {c.avgHifzPerStudent}/طالب · الخطة {c.planPct !== null ? `${c.planPct}% (${c.hifzPlanPages} ص)` : "بلا خطة"}
                          </small>
                        </div>
                        <div className="cm-metric">
                          <span className="muted">المراجعة</span>
                          <b>{c.reviewPages} صفحة</b>
                          <small className="muted">
                            الخطة {c.reviewPlanPct !== null ? `${c.reviewPlanPct}% (${c.reviewPlanPages} ص)` : "بلا خطة"}
                          </small>
                        </div>
                      </div>

                      <div className="muted cm-line">
                        حضور <b>{pctText(c.attendancePct)}</b>
                        {" · "}غياب <b>{pctText(c.absencePct)}</b>
                        {" · "}بعذر <b>{c.excused}</b>
                        {c.notMemorizedPct !== null && c.notMemorized > 0 && <>{" · "}مش حافظ <b>{c.notMemorizedPct}%</b></>}
                      </div>

                      <div className="muted cm-line">
                        اختبارات رسمية <b>{c.officialTests.passed}/{c.officialTests.total}</b>
                        {" · "}تجريبية <b>{c.trialTests.passed}/{c.trialTests.total}</b>
                        {" · "}سرد <b>{c.sards}</b>
                      </div>

                      <div className="actions no-image">
                        <Link className="btn ghost small" to={`/app/reports?circle=${c.id}&month=${month}`}>فتح الكشف الشهري</Link>
                      </div>
                    </div>
                  );
                })}
              </div>
              {!sortedMonthly.length && <div className="empty">لا توجد حلقات فعّالة ضمن نطاقك.</div>}
            </>
          )}
        </div>
      )}
    </main>
  );
}
