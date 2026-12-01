import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { Direction } from "@shared/constants";
import { countPages, countVerses, endAfterPages, isValidRange, mushafPageFor, nextStart, rangeDirection, type Position } from "@shared/quran";
import { CancelSessionBar } from "../components/CancelSession";
import { GroupReportSheet } from "../components/GroupReport";
import { PositionPicker } from "../components/PositionPicker";
import { Field, Icons, Sheet, useAction, useUi } from "../components/ui";
import { api } from "../lib/api";
import { ATTENDANCE_LABELS, fmtDay, fmtPos, todayIso, type Attendance } from "../lib/format";
import { initials, useFetch, useUrlState } from "../lib/hooks";
import { useActiveCircle } from "../lib/active-circle";
import { CircleSwitcher } from "../components/CircleSwitcher";
import { useMe } from "../lib/session";
import type { Circle } from "../lib/types";
import type { ReportTest } from "@shared/circle-report";

interface BoardStudent { id: string; name: string; direction: Direction; lastSurah: number; lastAyah: number; monthlyPlanPages: number; monthlyReviewPlanPages: number; nextStart: Position | null; reviewNext: Position | null; reviewLast: Position | null }
interface DailyRecord {
  id: string; studentId: string; date: string; attendance: Attendance; direction: Direction;
  fromSurah: number | null; fromAyah: number | null; toSurah: number | null; toAyah: number | null;
  verses: number; pages: number; grade: string; note: string;
  reviewFromSurah: number | null; reviewFromAyah: number | null; reviewToSurah: number | null; reviewToAyah: number | null; reviewPages: number; reviewGrade: string; reviewGeneral?: number | boolean; pending?: boolean;
  nextMemorizeFromSurah: number | null; nextMemorizeFromAyah: number | null; nextMemorizeToSurah: number | null; nextMemorizeToAyah: number | null;
  nextReviewFromSurah: number | null; nextReviewFromAyah: number | null; nextReviewToSurah: number | null; nextReviewToAyah: number | null; nextNote: string;
}
interface Board { date: string; circleId: string | null; circleName?: string; scheduled?: boolean; monthSessions?: number | null; cancellation?: { id: string; reason: string } | null; tests?: ReportTest[]; rows: Array<{ student: BoardStudent; record: DailyRecord | null; absenceNotice: string | null }> }

/** التسميع اليومي: لوحة طلاب الحلقة ليوم محدد، والضغط على طالب يفتح نموذج الحضور والتسميع. */
export function Daily() {
  const { user } = useMe();
  const isTeacher = user.role === "teacher";
  // /api/circles محصورة بالدور أصلاً، فالمعلّم يستقبل حلقاته هو — ومنها يختار (§15.5)
  const circles = useFetch<{ circles: Circle[] }>("/api/circles");
  const [date, setDate] = useUrlState("date", todayIso());
  // الحلقة النشطة مشتركة مع الكشف وطلابي وتُحفظ على الجهاز؛ مدير المرحلة الذي يدرّس حلقة (§15.3أ) تُفتح له حلقته أولاً
  const { circleId: effectiveCircle, setCircleId, active } = useActiveCircle(circles.data?.circles, user.id);
  const path = effectiveCircle ? `/api/daily/board?date=${date}&circleId=${effectiveCircle}` : null;
  const noCircle = !!circles.data && !active.length;
  const board = useFetch<Board>(path);
  const [editing, setEditing] = useState<{ student: BoardStudent; record: DailyRecord | null } | null>(null);
  const [reporting, setReporting] = useState(false);
  const [onlyUnrecorded, setOnlyUnrecorded] = useState(false);
  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({});
  useEffect(() => { setSavedIds({}); }, [effectiveCircle, date, board.data]);
  const rows = board.data?.rows ?? [];
  const isRecorded = (r: { student: BoardStudent; record: DailyRecord | null }) => !!r.record || !!savedIds[r.student.id];
  const done = rows.filter(isRecorded).length;
  const pendingCount = rows.length - done;
  const visibleRows = onlyUnrecorded ? rows.filter((r) => !isRecorded(r)) : rows;
  const nextRow = useMemo(() => {
    if (!editing) return null;
    const idx = rows.findIndex((r) => r.student.id === editing.student.id);
    if (idx < 0) return null;
    const canOpen = (r: { record: DailyRecord | null }) => !board.data?.cancellation || !!r.record;
    const after = rows.slice(idx + 1).filter(canOpen);
    const before = rows.slice(0, idx).filter(canOpen);
    const candidates = [...after, ...before];
    return candidates.find((r) => !isRecorded(r)) ?? (onlyUnrecorded ? null : after[0] ?? null);
  }, [editing, rows, board.data?.cancellation, onlyUnrecorded, savedIds]);

  return (
    <main className="page">
      <div className="page-head">
        <div><h1>التسميع اليومي</h1><p>{board.data?.circleName ? `${board.data.circleName} · ` : ""}{fmtDay(date)} · سُجّل {done} من {rows.length}</p></div>
        {board.data?.circleId && rows.length > 0 && <button className="btn ghost small" type="button" onClick={() => setReporting(true)}>{Icons.chat}تقرير للمجموعة</button>}
      </div>
      <CircleSwitcher circles={active} value={effectiveCircle} onChange={setCircleId} />
      <div className="search-row" style={{ flexWrap: "wrap" }}>
        <input className="input" type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value || todayIso())} aria-label="التاريخ" />
        {rows.length > 0 && (
          <button
            type="button"
            className={`btn small ${onlyUnrecorded ? "" : "ghost"}`}
            aria-pressed={onlyUnrecorded}
            onClick={() => setOnlyUnrecorded((v) => !v)}
          >
            لم يُسجَّل بعد ({pendingCount})
          </button>
        )}
      </div>
      {board.error && <div className="error-box">{board.error}</div>}
      {board.data?.circleId && <CancelSessionBar circleId={board.data.circleId} date={date} cancellation={board.data.cancellation ?? null} onChanged={board.reload} />}
      {board.data?.circleId && board.data.scheduled === false && (
        <div className="notice-box" style={{ marginBottom: 12 }}>تنبيه: هذا اليوم ليس من جدول الحلقة. يمكنك التسجيل إن كانت حصة تعويضية أو إضافية.</div>
      )}
      <div className="list">
        {visibleRows.map(({ student, record, absenceNotice }) => (
          <button key={student.id} type="button" className="card row-card" disabled={!!board.data?.cancellation && !record} onClick={() => setEditing({ student, record })}>
            <span className="avatar">{initials(student.name)}</span>
            <span className="grow">
              <b>{student.name}</b>
              {record?.pending && <small>بانتظار المزامنة</small>}
              {record ? (
                <>
                  <small>
                    {record.attendance === "absent" ? "غائب" : record.attendance === "excused" ? `بعذر: ${record.note}` : record.attendance === "not_memorized" ? (record.note ? `حضر ولم يسمّع: ${record.note}` : "حضر ولم يسمّع") : record.fromSurah
                      ? `حفظ: ${fmtPos({ surah: record.fromSurah, ayah: record.fromAyah! })} ← ${fmtPos(record.toSurah ? { surah: record.toSurah, ayah: record.toAyah! } : null)} · ${record.pages} ص`
                      : "بلا حفظ جديد"}
                    {record.grade ? ` · ${record.grade}` : ""}
                  </small>
                  {record.reviewFromSurah && (record.attendance === "present" || record.attendance === "late") && (
                    <small>مراجعة: {fmtPos({ surah: record.reviewFromSurah, ayah: record.reviewFromAyah! })} ← {fmtPos({ surah: record.reviewToSurah!, ayah: record.reviewToAyah! })} · {record.reviewPages} ص{record.reviewGrade ? ` · ${record.reviewGrade}` : ""}</small>
                  )}
                  {record.nextMemorizeFromSurah && (
                    <small>المطلوب القادم (حفظ): {fmtPos({ surah: record.nextMemorizeFromSurah, ayah: record.nextMemorizeFromAyah! })} ← {fmtPos({ surah: record.nextMemorizeToSurah!, ayah: record.nextMemorizeToAyah! })}</small>
                  )}
                  {record.nextReviewFromSurah && (
                    <small>المطلوب القادم (مراجعة): {fmtPos({ surah: record.nextReviewFromSurah, ayah: record.nextReviewFromAyah! })} ← {fmtPos({ surah: record.nextReviewToSurah!, ayah: record.nextReviewToAyah! })}</small>
                  )}
                </>
              ) : <small>{student.nextStart ? `يبدأ من ${fmtPos(student.nextStart)}` : "أتمّ المسار"}{student.reviewNext ? ` · المراجعة من ${fmtPos(student.reviewNext)}` : ""}</small>}
              {absenceNotice && <small style={{ color: "var(--gold)" }}>أبلغ ولي الأمر عن غيابه: {absenceNotice}</small>}
            </span>
            <span className={`chip ${record ? (record.attendance === "absent" ? "off" : record.attendance === "present" ? "" : "gold") : "gold"}`}>{record ? ATTENDANCE_LABELS[record.attendance] : "لم يُسجَّل"}</span>
          </button>
        ))}
        {!board.loading && !visibleRows.length && (
          <div className="empty">
            {onlyUnrecorded && rows.length > 0
              ? "تم تسجيل جميع طلاب الحلقة لهذا اليوم."
              : noCircle
                ? (isTeacher ? "لم تُسنَد إليك حلقة بعد." : "لا توجد حلقات فعّالة.")
                : "لا يوجد طلاب في هذه الحلقة."}
          </div>
        )}
      </div>
      {reporting && board.data?.circleId && (
        <GroupReportSheet circleId={board.data.circleId} date={date} onClose={() => setReporting(false)}
          students={rows.map((r) => ({ id: r.student.id, name: r.student.name, direction: r.student.direction }))}
          records={rows.flatMap((r) => (r.record ? [r.record] : []))} tests={board.data.tests ?? []} />
      )}
      {editing && (
        <DailyForm
          key={`${editing.student.id}:${date}`}
          date={date}
          monthSessions={board.data?.monthSessions ?? null}
          student={editing.student}
          record={editing.record}
          hasNext={!!nextRow}
          onClose={() => setEditing(null)}
          onSaved={(advance, deleted) => {
            const savedStudentId = editing.student.id;
            setSavedIds((prev) => deleted ? { ...prev, [savedStudentId]: false } : { ...prev, [savedStudentId]: true });
            if (advance && nextRow) setEditing({ student: nextRow.student, record: nextRow.record });
            else setEditing(null);
            void board.reload();
          }}
        />
      )}
    </main>
  );
}

function DailyForm({ date, monthSessions, student, record, hasNext, onClose, onSaved }: { date: string; monthSessions: number | null; student: BoardStudent; record: DailyRecord | null; hasNext: boolean; onClose: () => void; onSaved: (advance: boolean, deleted?: boolean) => void }) {
  const { settings } = useMe();
  const { busy, run } = useAction();
  const { confirm } = useUi();
  const dir = student.direction;
  const start = dir === "descending" ? 114 : 1;
  const hadReview = !!record?.reviewFromSurah;
  const initialFrom: Position = record?.fromSurah ? { surah: record.fromSurah, ayah: record.fromAyah! } : student.nextStart ?? { surah: student.lastSurah, ayah: Math.max(1, student.lastAyah) };
  const initialTo: Position = record?.toSurah ? { surah: record.toSurah, ayah: record.toAyah! } : initialFrom;
  // المراجعة: بداية اليوم مقترحة من نهاية آخر مراجعة، وللمحفّظ تغييرها بحرية
  const rInitFrom: Position = hadReview ? { surah: record!.reviewFromSurah!, ayah: record!.reviewFromAyah! } : student.reviewNext ?? { surah: start, ayah: 1 };
  const rInitTo: Position = hadReview ? { surah: record!.reviewToSurah!, ayah: record!.reviewToAyah! } : rInitFrom;
  const hadNextMemorize = !!record?.nextMemorizeFromSurah;
  const hadNextReview = !!record?.nextReviewFromSurah;
  const nMemInitFrom: Position = hadNextMemorize ? { surah: record!.nextMemorizeFromSurah!, ayah: record!.nextMemorizeFromAyah! } : record?.toSurah ? (nextStart(dir, initialTo) ?? initialTo) : initialFrom;
  const nMemInitTo: Position = hadNextMemorize ? { surah: record!.nextMemorizeToSurah!, ayah: record!.nextMemorizeToAyah! } : nMemInitFrom;
  const nRevInitFrom: Position = hadNextReview ? { surah: record!.nextReviewFromSurah!, ayah: record!.nextReviewFromAyah! } : hadReview ? (nextStart(dir, rInitTo) ?? rInitTo) : rInitFrom;
  const nRevInitTo: Position = hadNextReview ? { surah: record!.nextReviewToSurah!, ayah: record!.nextReviewToAyah! } : nRevInitFrom;
  const [attendance, setAttendance] = useState<Attendance>(record?.attendance ?? "present");
  const [doHifz, setDoHifz] = useState(record ? !!record.fromSurah || !hadReview : true);
  const [doReview, setDoReview] = useState(record ? hadReview : student.monthlyReviewPlanPages > 0);
  const [doNextMemorize, setDoNextMemorize] = useState(hadNextMemorize);
  const [doNextReview, setDoNextReview] = useState(hadNextReview);
  const [from, setFrom] = useState<Position>(initialFrom);
  const [to, setTo] = useState<Position>(initialTo);
  const [rFrom, setRFrom] = useState<Position>(rInitFrom);
  const [rTo, setRTo] = useState<Position>(rInitTo);
  const [nMemFrom, setNMemFrom] = useState<Position>(nMemInitFrom);
  const [nMemTo, setNMemTo] = useState<Position>(nMemInitTo);
  const [nRevFrom, setNRevFrom] = useState<Position>(nRevInitFrom);
  const [nRevTo, setNRevTo] = useState<Position>(nRevInitTo);
  const [nNote, setNNote] = useState(record?.nextNote ?? "");
  const [grade, setGrade] = useState(record?.grade ?? "");
  const [rGrade, setRGrade] = useState(record?.reviewGrade ?? "");
  const [rGeneral, setRGeneral] = useState(!!record?.reviewGeneral);
  const [note, setNote] = useState(record?.note ?? "");

  const attends = attendance === "present" || attendance === "late";
  const needsNote = attendance === "excused" || attendance === "late";
  const noteOk = !needsNote || note.trim().length >= 2;
  const hifzValid = !attends || !doHifz || isValidRange(dir, from, to);
  const rDir = rangeDirection(dir, rFrom, rTo);
  const reviewValid = !attends || !doReview || rDir !== null;
  const nMemValid = !doNextMemorize || isValidRange(dir, nMemFrom, nMemTo);
  const nRevDir = rangeDirection(dir, nRevFrom, nRevTo);
  const nRevValid = !doNextReview || nRevDir !== null;
  const nextValid = !attends || (nMemValid && nRevValid);
  // حصة اللقاء من الخطة الشهرية = خطة الشهر ÷ عدد حصص الحلقة فيه (مقترح يعدّله المحفّظ)
  const memShare = monthSessions ? student.monthlyPlanPages / monthSessions : 0;
  const revShare = monthSessions ? student.monthlyReviewPlanPages / monthSessions : 0;
  const fmtShare = (n: number) => String(Math.round(n * 10) / 10);
  const nothing = attends && !doHifz && !doReview;
  const valid = hifzValid && reviewValid && nextValid && !nothing;
  const calc = useMemo(() => (attends && doHifz && hifzValid ? { verses: countVerses(dir, from, to), pages: countPages(dir, from, to) } : null), [attends, doHifz, hifzValid, dir, from, to]);
  const rCalc = useMemo(() => (attends && doReview && rDir ? { verses: countVerses(rDir, rFrom, rTo), pages: countPages(rDir, rFrom, rTo) } : null), [attends, doReview, rDir, rFrom, rTo]);

  const save = async (advance: boolean) => {
    if (attends && doHifz && calc && calc.pages > 10) {
      const ok = await confirm({
        title: `تأكيد تسجيل ${calc.pages} صفحة حفظ جديد`,
        message: `أنت على وشك تسجيل ${calc.pages} صفحة حفظ جديد (${calc.verses} آية) في يوم واحد. هل نطاق الحفظ صحيح؟`,
        confirmLabel: "نعم، احفظ"
      });
      if (!ok) return;
    }
    const body = {
      studentId: student.id, date, attendance,
      from: attends && doHifz ? from : null, to: attends && doHifz ? to : null, grade: attends && doHifz ? grade : "",
      review: attends && doReview ? { from: rFrom, to: rTo, grade: rGrade, general: rGeneral } : null,
      next: attends && (doNextMemorize || doNextReview) ? {
        memorize: doNextMemorize ? { from: nMemFrom, to: nMemTo } : null,
        review: doNextReview ? { from: nRevFrom, to: nRevTo } : null,
        note: nNote
      } : null,
      note
    };
    if (await run(() => api("/api/daily", { method: "POST", body }), "تم حفظ السجل")) onSaved(advance);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save(false);
  };
  const remove = async () => {
    if (!record || !(await confirm({ title: "حذف سجل اليوم؟", confirmLabel: "حذف", danger: true }))) return;
    if (await confirm({ title: "تأكيد الحذف", message: "هل أنت متأكد؟ لا يمكن التراجع.", confirmLabel: "حذف", danger: true }) && await run(() => api(`/api/daily/${record.id}`, { method: "DELETE" }), "حذف")) onSaved(false, true);
  };
  const gradeSelect = (value: string, set: (v: string) => void) => (
    <Field label="التقييم">
      <select value={value} onChange={(e) => set(e.target.value)}>
        <option value="">بلا تقييم</option>
        {settings.recitationGrades.map((g) => <option key={g}>{g}</option>)}
      </select>
    </Field>
  );

  return (
    <Sheet title="تسجيل التسميع" onClose={onClose}>
      <form className="form-grid" onSubmit={submit}>
        <div className="rec-student">
          <span className="avatar">{initials(student.name)}</span>
          <span>
            <b>{student.name}</b>
            <small>{fmtDay(date)}{student.nextStart ? ` · يبدأ من ${fmtPos(student.nextStart)}` : ""}</small>
          </span>
        </div>
        <div className="radio-row chips" role="radiogroup" aria-label="الحضور">
          {(Object.keys(ATTENDANCE_LABELS) as Attendance[]).map((a) => (
            <label key={a}><input type="radio" name="attendance" checked={attendance === a} onChange={() => setAttendance(a)} />{ATTENDANCE_LABELS[a]}</label>
          ))}
        </div>
        {attends && (
          <>
            <section className="rec-card">
              <label className="rec-head">
                <span className="ico-badge">{Icons.scroll}</span>المراجعة (تُسجَّل أولاً)
                <input type="checkbox" checked={doReview} onChange={(e) => setDoReview(e.target.checked)} />
              </label>
              {doReview && (
                <>
                  <p className="muted" style={{ margin: 0, fontSize: ".85rem" }}>
                    {student.reviewLast ? `آخر مراجعة انتهت عند ${fmtPos(student.reviewLast)}؛ البداية مقترحة بعدها ويمكنك تغييرها.` : "أول مراجعة مسجَّلة: اختر بداية المراجعة ونهايتها."}
                  </p>
                  <PositionPicker label="من" value={rFrom} onChange={setRFrom} />
                  <PositionPicker label="إلى" value={rTo} onChange={setRTo} />
                  {!reviewValid ? <div className="error-box">نهاية المراجعة تسبق بدايتها.</div> : rCalc && (
                    <div className="card" style={{ background: "var(--green-soft)" }}><b>{rCalc.verses} آية · {rCalc.pages} صفحة</b></div>
                  )}
                  {gradeSelect(rGrade, setRGrade)}
                  <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <input type="checkbox" checked={rGeneral} onChange={(e) => setRGeneral(e.target.checked)} style={{ width: 18, height: 18 }} />مراجعة عامة (تجهيز لاختبار أو سرد) — تُكتب «مراجعة» فقط في تقرير المجموعة
                  </label>
                </>
              )}
            </section>
            <section className="rec-card">
              <label className="rec-head">
                <span className="ico-badge">{Icons.book}</span>الحفظ الجديد
                <input type="checkbox" checked={doHifz} onChange={(e) => setDoHifz(e.target.checked)} />
              </label>
              {doHifz && (
                <>
                  <p className="muted" style={{ margin: 0, fontSize: ".85rem" }}>{dir === "descending" ? "اتجاه الحفظ: من الناس إلى الفاتحة" : "اتجاه الحفظ: من الفاتحة إلى الناس"} — البداية مقترحة تلقائياً بعد آخر ما حفظه.</p>
                  <PositionPicker label="من" value={from} onChange={setFrom} />
                  <PositionPicker label="إلى" value={to} onChange={setTo} />
                  {!hifzValid ? <div className="error-box">النهاية يجب ألا تسبق البداية وفق اتجاه حفظ الطالب.</div> : calc && (
                    <div className="card" style={{ background: "var(--green-soft)" }}>
                      <b>{calc.verses} آية · {calc.pages} صفحة</b>
                      <div className="muted" style={{ fontSize: ".85rem" }}>من صفحة {mushafPageFor(from.surah, from.ayah)} إلى صفحة {mushafPageFor(to.surah, to.ayah)} (مصحف المدينة)</div>
                    </div>
                  )}
                  {gradeSelect(grade, setGrade)}
                </>
              )}
            </section>
            {nothing && <div className="error-box">فعّل المراجعة أو الحفظ الجديد (واحداً على الأقل).</div>}
            <section className="rec-card">
              <b className="rec-head"><span className="ico-badge">{Icons.calendar}</span>المطلوب في اللقاء القادم</b>
              <p className="muted" style={{ margin: 0, fontSize: ".85rem" }}>يمكن تحديد حفظ ومراجعة معاً؛ يُرسَل إشعاراً فورياً لولي الأمر بما هو مطلوب من الطالب في اللقاء القادم.</p>
              <label style={{ display: "flex", gap: 8, alignItems: "center", fontWeight: 700 }}>
                <input type="checkbox" checked={doNextMemorize} onChange={(e) => {
                  const checked = e.target.checked;
                  setDoNextMemorize(checked);
                  if (checked && !hadNextMemorize) {
                    const base = doHifz && hifzValid ? (nextStart(dir, to) ?? to) : nMemInitFrom;
                    setNMemFrom(base);
                    setNMemTo(memShare > 0 ? endAfterPages(dir, base, memShare) : base);
                  }
                }} style={{ width: 18, height: 18 }} />حفظ
              </label>
              {doNextMemorize && (
                <>
                  <PositionPicker label="من" value={nMemFrom} onChange={setNMemFrom} />
                  <PositionPicker label="إلى" value={nMemTo} onChange={setNMemTo} />
                  {memShare > 0 && <button className="btn ghost small" type="button" onClick={() => setNMemTo(endAfterPages(dir, nMemFrom, memShare))}>اقتراح النهاية من الخطة (≈ {fmtShare(memShare)} صفحة)</button>}
                  {!nMemValid && <div className="error-box">نهاية حفظ اللقاء القادم يجب ألا تسبق بدايته وفق اتجاه حفظ الطالب.</div>}
                </>
              )}
              <label style={{ display: "flex", gap: 8, alignItems: "center", fontWeight: 700 }}>
                <input type="checkbox" checked={doNextReview} onChange={(e) => {
                  const checked = e.target.checked;
                  setDoNextReview(checked);
                  if (checked && !hadNextReview) {
                    const baseDir = doReview && rDir ? rDir : dir;
                    const base = doReview && rDir ? (nextStart(rDir, rTo) ?? rTo) : nRevInitFrom;
                    setNRevFrom(base);
                    setNRevTo(revShare > 0 ? endAfterPages(baseDir, base, revShare) : base);
                  }
                }} style={{ width: 18, height: 18 }} />مراجعة
              </label>
              {doNextReview && (
                <>
                  <PositionPicker label="من" value={nRevFrom} onChange={setNRevFrom} />
                  <PositionPicker label="إلى" value={nRevTo} onChange={setNRevTo} />
                  {revShare > 0 && <button className="btn ghost small" type="button" onClick={() => setNRevTo(endAfterPages(nRevDir ?? dir, nRevFrom, revShare))}>اقتراح النهاية من الخطة (≈ {fmtShare(revShare)} صفحة)</button>}
                  {!nRevValid && <div className="error-box">نهاية مراجعة اللقاء القادم تسبق بدايتها.</div>}
                </>
              )}
              {(doNextMemorize || doNextReview) && (
                <Field label="ملاحظة لولي الأمر (اختياري)"><textarea value={nNote} onChange={(e) => setNNote(e.target.value)} maxLength={300} /></Field>
              )}
            </section>
          </>
        )}
        <Field label={attendance === "excused" ? "سبب العذر (إجباري)" : attendance === "late" ? "سبب التأخر (إجباري)" : "ملاحظة لولي الأمر (اختياري)"}>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        </Field>
        <div className="actions sticky-save">
          <button className="btn" type="submit" disabled={busy || !valid || !noteOk}>{record ? "حفظ التعديل" : "حفظ"}</button>
          {hasNext && (
            <button className="btn gold" type="button" disabled={busy || !valid || !noteOk} onClick={() => void save(true)}>
              حفظ والتالي
            </button>
          )}
          {record && !record.pending && <button className="btn ghost danger" type="button" onClick={() => void remove()}>حذف السجل</button>}
        </div>
      </form>
    </Sheet>
  );
}
