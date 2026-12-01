import { useMemo } from "react";
import { Link } from "react-router-dom";
import { filterFollowUpStudents, isFollowUpReasonKind, type FollowUpReason, type FollowUpReasonKind } from "@shared/followup";
import { SURAHS } from "@shared/quran-data";
import { ContactIcons } from "../components/Contact";
import { useFetch, useUrlState } from "../lib/hooks";
import { useMe } from "../lib/session";

interface GuardianContact {
  name: string;
  waCc: string;
  waNational: string;
  callPhone: string;
}

interface Row {
  id: string;
  name: string;
  circleId: string;
  circleName: string;
  lastSurah: number;
  lastAyah: number;
  memorizedParts: number;
  planPages: number;
  lastReciteDate: string | null;
  guardian: GuardianContact | null;
  reasons: FollowUpReason[];
}

export interface FollowUpData {
  month: string;
  thresholds: { absenceCount: number; noReciteDays: number; planLagPct: number };
  total: number;
  students: Row[];
}

const REASON_TABS: ReadonlyArray<{ key: "" | FollowUpReasonKind; label: string }> = [
  { key: "", label: "الكل" },
  { key: "absence", label: "غياب" },
  { key: "noRecite", label: "بلا تسميع" },
  { key: "planLag", label: "تأخر عن الخطة" }
];

function reasonText(r: FollowUpReason): string {
  if (r.kind === "absence") return `غاب ${r.count} ${r.count === 1 ? "مرة" : "مرات"} هذا الشهر`;
  if (r.kind === "noRecite") return r.never ? `لم يسمّع منذ التحاقه (${r.days} يوماً)` : `لم يسمّع منذ ${r.days} يوماً`;
  return `متأخر ${r.lagPct}% عن الخطة: أنجز ${r.pages} من ${r.expectedPages} صفحة متوقعة`;
}

function studentPosition(s: Row): string | null {
  const surah = SURAHS[s.lastSurah - 1]?.[0];
  if (!surah) return null;
  return `سورة ${surah}${s.lastAyah ? ` — آية ${s.lastAyah}` : ""}`;
}

/** بطاقة الرئيسية: عدد الطلاب الذين يحتاجون متابعة ضمن نطاق المستخدم، ورابط القائمة. */
export function AttentionCard() {
  const { data } = useFetch<FollowUpData>("/api/stats/follow-up");
  if (!data) return null;
  const n = data.students.length;
  return (
    <Link className="card row-card" to="/app/attention">
      <span className={`chip${n ? " off" : ""}`}>{n}</span>
      <span className="grow"><b>طلاب يحتاجون متابعة</b><small>{n ? "غياب متكرر أو تأخر عن الخطة أو انقطاع عن التسميع" : "لا أحد يحتاج متابعة الآن"}</small></span>
      <span className="chev" aria-hidden="true">‹</span>
    </Link>
  );
}

/** «طلاب يحتاجون متابعة» (§14.7): الأسباب والحدود من إعدادات المدير، والنطاق بحسب الدور. */
export function Attention() {
  const { user } = useMe();
  const { data, error, loading } = useFetch<FollowUpData>("/api/stats/follow-up");
  const [circle, setCircle] = useUrlState("circle");
  const [rawReason, setReason] = useUrlState("reason");
  const reason: "" | FollowUpReasonKind = isFollowUpReasonKind(rawReason) ? rawReason : "";
  const th = data?.thresholds;
  const allStudents = data?.students ?? [];

  const circles = useMemo(() => {
    const map = new Map<string, { id: string; name: string; count: number }>();
    for (const s of allStudents) {
      const existing = map.get(s.circleId);
      if (existing) existing.count += 1;
      else map.set(s.circleId, { id: s.circleId, name: s.circleName, count: 1 });
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "ar"));
  }, [allStudents]);

  const inCircle = useMemo(() => filterFollowUpStudents(allStudents, { circleId: circle }), [allStudents, circle]);
  const filtered = useMemo(() => filterFollowUpStudents(allStudents, { circleId: circle, reason }), [allStudents, circle, reason]);

  const reasonCounts = useMemo(() => {
    const counts: Record<"" | FollowUpReasonKind, number> = { "": inCircle.length, absence: 0, noRecite: 0, planLag: 0 };
    for (const s of inCircle) {
      for (const r of s.reasons) counts[r.kind] += 1;
    }
    return counts;
  }, [inCircle]);

  const hasFilters = !!(circle || reason);

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>طلاب يحتاجون متابعة</h1>
          <p>{data ? `${filtered.length} من ${allStudents.length} طالباً` : "حسب الحدود المضبوطة في الإعدادات"}</p>
        </div>
      </div>
      {error && <div className="error-box">{error}</div>}
      {th && (
        <p className="muted" style={{ margin: 0 }}>
          يظهر الطالب عند: {th.absenceCount} غيابات في الشهر، أو {th.noReciteDays} أيام بلا تسميع، أو تأخر {th.planLagPct}% عن الخطة الشهرية.
          {user.role === "admin" && <> <Link to="/app/settings">تعديل الحدود</Link></>}
        </p>
      )}
      {allStudents.length > 0 && (
        <>
          {(circles.length > 1 || circle) && (
            <div className="search-row">
              <select className="input" value={circle} onChange={(e) => setCircle(e.target.value)} aria-label="تصفية حسب الحلقة">
                <option value="">كل الحلقات ({allStudents.length})</option>
                {circles.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.count})</option>)}
              </select>
            </div>
          )}
          <div className="tabs" role="group" aria-label="تصفية حسب السبب">
            {REASON_TABS.map((t) => (
              <button key={t.key || "all"} type="button" aria-pressed={reason === t.key} onClick={() => setReason(t.key)}>
                {t.label} ({reasonCounts[t.key]})
              </button>
            ))}
          </div>
        </>
      )}
      {loading && <p className="muted">جارٍ التحميل…</p>}
      <div className="list">
        {filtered.map((s) => (
          <div className="card row-card" style={{ alignItems: "flex-start" }} key={s.id}>
            <Link className="row-main" to={`/app/follow-up?studentId=${encodeURIComponent(s.id)}`} style={{ textDecoration: "none", alignItems: "flex-start" }}>
              <span className="grow">
                <b>{s.name}</b>
                <small>{s.circleName}</small>
                <span style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                  {s.reasons.map((r) => <span className="chip off" key={r.kind}>{reasonText(r)}</span>)}
                </span>
              </span>
              <span className="chev" aria-hidden="true">‹</span>
            </Link>
            {s.guardian && (
              <ContactIcons
                cc={s.guardian.waCc}
                national={s.guardian.waNational}
                callNational={s.guardian.callPhone}
                label={`ولي أمر ${s.name}`}
                subject={`بخصوص الطالب ${s.name}`}
                templates={{
                  guardian: s.guardian.name,
                  students: [{
                    name: s.name,
                    circle: s.circleName,
                    memorized: s.memorizedParts,
                    plan: s.planPages,
                    position: studentPosition(s)
                  }]
                }}
              />
            )}
          </div>
        ))}
      </div>
      {data && !allStudents.length && <div className="empty">لا يوجد طالب يحتاج متابعة ضمن {data.total} طالباً في نطاقك.</div>}
      {data && allStudents.length > 0 && !filtered.length && (
        <div className="empty">
          لا يوجد طلاب مطابقون للتصفية الحالية.
          {hasFilters && <div style={{ marginTop: 10 }}><button className="btn ghost small" type="button" onClick={() => { setCircle(""); setReason(""); }}>عرض الكل</button></div>}
        </div>
      )}
    </main>
  );
}
