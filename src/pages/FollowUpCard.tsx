import { useRef, useState } from "react";
import { planPace } from "@shared/pace";
import { useAction } from "../components/ui";
import { saveAsImage } from "../lib/image-export";
import { fmtDay, fmtPos, TEST_TYPE_LABELS } from "../lib/format";
import { useFetch } from "../lib/hooks";
import { useMe } from "../lib/session";

interface Card {
  student: { id: string; name: string; circleName: string | null };
  period: "week" | "month"; from: string; to: string;
  attendance: { sessions: number; present: number; late: number; absent: number; excused: number; notMemorized: number };
  pages: number; reviewPages: number;
  month: { pages: number; planPages: number; percent: number; reviewPages: number; reviewPlanPages: number; reviewPercent: number };
  next: { date: string; mfs: number | null; mfa: number | null; mts: number | null; mta: number | null; rfs: number | null; rfa: number | null; rts: number | null; rta: number | null; note: string } | null;
  tests: Array<{ kind: string; testType: string; parts: number; rangeText: string; testDate: string | null; score: number | null; passed: number | null }>;
  teacherNote: { date: string; text: string } | null;
}

const range = (a: number | null, b: number | null, c: number | null, d: number | null) =>
  a && b && c && d ? `${fmtPos({ surah: a, ayah: b })} ← ${fmtPos({ surah: c, ayah: d })}` : null;

const PERIOD_LABELS = { week: "آخر أسبوع", month: "هذا الشهر" } as const;

/** بطاقة المتابعة لولي الأمر (§14.8): أسبوعية/شهرية، تُحفظ صورة PNG بهوية المركز. */
export function FollowUpCard({ studentId }: { studentId?: string }) {
  const { center } = useMe();
  const [period, setPeriod] = useState<"week" | "month">("week");
  const { data, error } = useFetch<Card>(`/api/portal/card?period=${period}${studentId ? `&studentId=${studentId}` : ""}`);
  const ref = useRef<HTMLDivElement>(null);
  const { busy, run } = useAction();

  const memo = data?.next && range(data.next.mfs, data.next.mfa, data.next.mts, data.next.mta);
  const rev = data?.next && range(data.next.rfs, data.next.rfa, data.next.rts, data.next.rta);
  const hasNext = Boolean(data?.next && (memo || rev || data.next.note));
  const pace = data ? planPace(data.month.planPages, data.month.pages, data.to) : null;
  const presentTotal = data ? data.attendance.present + data.attendance.late : 0;

  return (
    <div ref={ref} className="card followup-card">
      <header className="followup-head">
        <div className="followup-brand">
          <span className="followup-logo">
            <img src={center.logo || "/brand/logo-512.webp"} alt="" />
          </span>
          <div className="followup-brand-text">
            <b>{center.name}</b>
            <span>بطاقة متابعة الطالب</span>
          </div>
          <span className="followup-period-chip">{PERIOD_LABELS[period]}</span>
        </div>
        {data && (
          <div className="followup-student">
            <h3>{data.student.name}</h3>
            <div className="followup-meta">
              {data.student.circleName ?? "بلا حلقة"} · من {fmtDay(data.from)} إلى {fmtDay(data.to)}
            </div>
          </div>
        )}
      </header>

      <div className="tabs no-image" role="tablist">
        {(["week", "month"] as const).map((k) => (
          <button key={k} type="button" aria-pressed={period === k} onClick={() => setPeriod(k)}>
            {PERIOD_LABELS[k]}
          </button>
        ))}
      </div>

      {error && <div className="error-box">{error}</div>}
      {!data && !error && <p className="muted" style={{ margin: 0 }}>جارٍ التحميل…</p>}

      {data && (
        <>
          {hasNext && data.next && (
            <section className="followup-next" aria-label="المطلوب في اللقاء القادم">
              <h4>المطلوب في اللقاء القادم</h4>
              {memo && <div className="followup-next-row"><b>الحفظ:</b> <span>{memo}</span></div>}
              {rev && <div className="followup-next-row"><b>المراجعة:</b> <span>{rev}</span></div>}
              {data.next.note && <div className="followup-next-note">{data.next.note}</div>}
            </section>
          )}

          <section className="followup-section" aria-label="ملخص الفترة">
            <div className="followup-stats">
              <div className="followup-stat">
                <span>الحضور</span>
                <b>{data.attendance.sessions ? `${presentTotal}/${data.attendance.sessions}` : "—"}</b>
              </div>
              <div className="followup-stat">
                <span>حفظ جديد</span>
                <b>{data.pages} <small>صفحة</small></b>
              </div>
              <div className="followup-stat">
                <span>مراجعة</span>
                <b>{data.reviewPages} <small>صفحة</small></b>
              </div>
            </div>
            <div className="followup-att-detail muted">
              {data.attendance.sessions
                ? `حاضر ${presentTotal} · غائب ${data.attendance.absent} · بعذر ${data.attendance.excused}${data.attendance.notMemorized ? ` · مش حافظ ${data.attendance.notMemorized}` : ""}`
                : "لا لقاءات مسجّلة في هذه الفترة"}
            </div>
          </section>

          <section className="followup-section" aria-label="إنجاز خطة الشهر">
            <h4 className="followup-subhead">إنجاز خطة الشهر</h4>
            <div>
              <div className="followup-progress-head">
                <span>الحفظ: {data.month.pages} من {data.month.planPages} صفحة</span>
                <b>{data.month.percent}%</b>
              </div>
              <div className="progress"><i style={{ width: `${Math.min(100, data.month.percent)}%` }} /></div>
              {pace && pace.status !== "early" && (
                <small className="muted" style={{ display: "block" }}>
                  {pace.status === "done"
                    ? "ما شاء الله، أُنجزت خطة هذا الشهر"
                    : pace.status === "ahead"
                      ? `على الوتيرة المتوقعة (المتوقع حتى اليوم نحو ${pace.expectedPages} صفحة)`
                      : `المتوقع حتى اليوم نحو ${pace.expectedPages} صفحة، والباقي يُستدرك بإذن الله`}
                </small>
              )}
            </div>
            <div>
              <div className="followup-progress-head">
                <span>المراجعة: {data.month.reviewPages} من {data.month.reviewPlanPages} صفحة</span>
                <b>{data.month.reviewPercent}%</b>
              </div>
              <div className="progress"><i style={{ width: `${Math.min(100, data.month.reviewPercent)}%` }} /></div>
            </div>
          </section>

          {data.tests.length > 0 && (
            <section className="followup-section" aria-label="آخر الاختبارات">
              <h4 className="followup-subhead">آخر الاختبارات</h4>
              <div className="followup-tests">
                {data.tests.map((t, i) => (
                  <div key={i} className="followup-test">
                    <div>
                      <b>{t.kind === "trial" ? "تجريبي" : "رسمي"} — {TEST_TYPE_LABELS[t.testType]} {t.parts} أجزاء</b>
                      {(t.rangeText || t.testDate) && (
                        <small className="muted" style={{ display: "block" }}>
                          {t.rangeText}{t.rangeText && t.testDate ? " · " : ""}{t.testDate ?? ""}
                        </small>
                      )}
                    </div>
                    <span className={`chip ${t.passed ? "" : "off"}`}>
                      {t.score} · {t.passed ? "ناجح" : "دون النجاح"}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {data.teacherNote && (
            <div className="followup-note">
              <b>ملاحظة المحفّظ ({fmtDay(data.teacherNote.date)}):</b> {data.teacherNote.text}
            </div>
          )}

          <div className="actions no-image">
            <button
              className="btn ghost small"
              type="button"
              disabled={busy}
              onClick={() => {
                if (ref.current) {
                  void run(() => saveAsImage(ref.current!, `متابعة-${data.student.name}-${data.to}`), "تم حفظ صورة البطاقة");
                }
              }}
            >
              حفظ البطاقة كصورة
            </button>
          </div>
        </>
      )}
    </div>
  );
}
