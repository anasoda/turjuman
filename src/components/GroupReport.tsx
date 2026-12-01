import { useEffect, useMemo, useRef, useState } from "react";
import { dailyReportText, monthOfDate, periodReportText, weekOf, type ReportPlan, type ReportRecord, type ReportSard, type ReportStudent, type ReportTest } from "@shared/circle-report";
import { useFetch } from "../lib/hooks";
import { Field, Icons, Sheet, useUi } from "./ui";

type Kind = "daily" | "weekly" | "monthly";
const KIND_LABELS: Record<Kind, string> = { daily: "يومي", weekly: "أسبوعي", monthly: "شهري" };
interface Summary { students: ReportStudent[]; records: ReportRecord[]; tests: ReportTest[]; sards: ReportSard[]; plans: ReportPlan[] }

/** تقرير الحلقة لمجموعة الأهالي: يُولَّد نصاً قابلاً للتعديل، ثم يُنسخ أو يُفتح في واتساب. */
export function GroupReportSheet({ circleId, date, students, records, tests, onClose }: {
  circleId: string; date: string; students: ReportStudent[]; records: ReportRecord[]; tests: ReportTest[]; onClose: () => void;
}) {
  const { toast } = useUi();
  const [kind, setKind] = useState<Kind>("daily");
  const [withDua, setWithDua] = useState(false);
  const period = kind === "weekly" ? weekOf(date) : monthOfDate(date);
  const summary = useFetch<Summary>(kind === "daily" ? null : `/api/daily/summary?circleId=${circleId}&from=${period.from}&to=${period.to}`);
  const daily = useMemo(() => dailyReportText(date, students, records, tests, withDua), [date, students, records, tests, withDua]);
  const generated = kind === "daily" ? daily.text : summary.data
    ? periodReportText({
      ...summary.data, withDua, heading: period.heading,
      title: kind === "weekly" ? "التقرير الأسبوعي للحلقة" : "التقرير الشهري للحلقة",
      planLabel: kind === "weekly" ? "من خطة الشهر" : "من الخطة"
    })
    : "";
  const [text, setText] = useState(generated);
  useEffect(() => setText(generated), [generated]);
  const area = useRef<HTMLTextAreaElement>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      area.current?.select();
      document.execCommand("copy");
    }
    toast("نُسخ التقرير");
  };

  const isLoading = kind !== "daily" && summary.loading;
  const disabled = isLoading || !text.trim();

  return (
    <Sheet title="تقرير للمجموعة" onClose={onClose}>
      <div className="form-grid">
        <div className="radio-row chips" role="radiogroup" aria-label="نوع التقرير">
          {(Object.keys(KIND_LABELS) as Kind[]).map((k) => (
            <label key={k}><input type="radio" name="report-kind" checked={kind === k} onChange={() => setKind(k)} />{KIND_LABELS[k]}</label>
          ))}
        </div>
        {kind === "daily" && daily.missing.length > 0 && (
          <div className="notice-box">لم يُسجَّل {daily.missing.length} من {students.length}: {daily.missing.join("، ")}. لن يظهروا في التقرير.</div>
        )}
        {kind !== "daily" && summary.error && <div className="error-box">{summary.error}</div>}
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input type="checkbox" checked={withDua} onChange={(e) => setWithDua(e.target.checked)} style={{ width: 18, height: 18 }} />إضافة الدعاء في آخر التقرير
        </label>
        <Field label="نص التقرير (يمكن تعديله قبل الإرسال)">
          <textarea ref={area} value={isLoading ? "جارٍ التحميل…" : text} disabled={isLoading} onChange={(e) => setText(e.target.value)} rows={14} style={{ direction: "rtl" }} />
        </Field>
        <div className="actions">
          <button className="btn" type="button" disabled={disabled} onClick={() => void copy()}>{Icons.clipboard}نسخ</button>
          {disabled ? (
            <button className="btn ghost" type="button" disabled>{Icons.chat}فتح في واتساب</button>
          ) : (
            <a className="btn ghost" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">{Icons.chat}فتح في واتساب</a>
          )}
        </div>
      </div>
    </Sheet>
  );
}
