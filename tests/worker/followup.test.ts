import { describe, expect, it } from "vitest";
import { daysBetween, filterFollowUpStudents, followUpReasons, isFollowUpReasonKind, PLAN_LAG_MIN_DAY, type FollowUpInput, type FollowUpReason } from "../../shared/followup";

const TH = { absenceCount: 3, noReciteDays: 7, planLagPct: 30 };
const base: FollowUpInput = { absences: 0, lastReciteDate: "2026-10-19", joinedAt: "2025-09-01", planPages: 0, pages: 0, today: "2026-10-20" };
const kinds = (i: Partial<FollowUpInput>, th = TH) => followUpReasons({ ...base, ...i }, th).map((r) => r.kind);

describe("طلاب يحتاجون متابعة", () => {
  it("لا سبب عند طالب منتظم", () => {
    expect(kinds({})).toEqual([]);
  });

  it("الغياب: عند الحد أو فوقه فقط", () => {
    expect(kinds({ absences: 2 })).toEqual([]);
    expect(kinds({ absences: 3 })).toEqual(["absence"]);
    expect(kinds({ absences: 5 })).toEqual(["absence"]);
    expect(kinds({ absences: 1 }, { ...TH, absenceCount: 1 })).toEqual(["absence"]);
  });

  it("بلا تسميع: العدّ من آخر حضور، والحدّ شامل", () => {
    expect(kinds({ lastReciteDate: "2026-10-14" })).toEqual([]); // 6 أيام
    const r = followUpReasons({ ...base, lastReciteDate: "2026-10-13" }, TH); // 7 أيام
    expect(r).toEqual([{ kind: "noRecite", days: 7, never: false }]);
  });

  it("الحصة الملغاة لا تُحتسب انقطاعاً: العدّ من آخر إلغاء إن كان أحدث", () => {
    expect(kinds({ lastReciteDate: "2026-10-05", lastCancelledDate: "2026-10-19" })).toEqual([]);
    expect(kinds({ lastReciteDate: "2026-10-05", lastCancelledDate: "2026-10-01" })).toEqual(["noRecite"]);
    expect(kinds({ lastReciteDate: "2026-10-05", lastCancelledDate: null })).toEqual(["noRecite"]);
  });

  it("بلا تسميع قط: العدّ من تاريخ الالتحاق، ومن التحق حديثاً لا يُنبَّه", () => {
    expect(followUpReasons({ ...base, lastReciteDate: null, joinedAt: "2026-10-01" }, TH)).toEqual([{ kind: "noRecite", days: 19, never: true }]);
    expect(kinds({ lastReciteDate: null, joinedAt: "2026-10-18" })).toEqual([]);
    expect(kinds({ lastReciteDate: null, joinedAt: null })).toEqual([]);
  });

  it("التأخر عن الخطة: متناسب مع أيام الشهر، والحدّ شامل", () => {
    // 31 يوماً، اليوم 20، خطة 31 صفحة ← المتوقع 20 صفحة
    const at = (pages: number) => followUpReasons({ ...base, planPages: 31, pages }, TH);
    expect(at(20)).toEqual([]);
    expect(at(15)).toEqual([]); // تأخر 25%
    expect(at(14)).toEqual([{ kind: "planLag", lagPct: 30, expectedPages: 20, pages: 14, planPages: 31 }]); // 30% بالضبط
    expect(at(0)).toMatchObject([{ kind: "planLag", lagPct: 100 }]);
    expect(at(40)).toEqual([]); // متقدم على الخطة
  });

  it("لا قياس للتأخر بلا خطة أو قبل اليوم الذي يبدأ عنده القياس", () => {
    expect(kinds({ planPages: 0, pages: 0 })).toEqual([]);
    const early = `2026-10-${String(PLAN_LAG_MIN_DAY - 1).padStart(2, "0")}`;
    expect(kinds({ planPages: 30, pages: 0, today: early, lastReciteDate: early })).toEqual([]);
    const first = `2026-10-${String(PLAN_LAG_MIN_DAY).padStart(2, "0")}`;
    expect(kinds({ planPages: 30, pages: 0, today: first, lastReciteDate: first })).toEqual(["planLag"]);
  });

  it("الأسباب تجتمع", () => {
    expect(kinds({ absences: 4, lastReciteDate: "2026-10-01", planPages: 30, pages: 2 })).toEqual(["absence", "noRecite", "planLag"]);
  });

  it("عدد الأيام يعبر حدود الشهور والسنوات", () => {
    expect(daysBetween("2026-09-28", "2026-10-03")).toBe(5);
    expect(daysBetween("2025-12-30", "2026-01-02")).toBe(3);
    expect(daysBetween("2026-10-20", "2026-10-20")).toBe(0);
  });
});

describe("تصفية قائمة المتابعة حسب الحلقة والسبب", () => {
  const sample: Array<{ id: string; circleId: string; reasons: FollowUpReason[] }> = [
    { id: "s1", circleId: "c1", reasons: [{ kind: "absence", count: 3 }] },
    { id: "s2", circleId: "c1", reasons: [{ kind: "noRecite", days: 8, never: false }, { kind: "planLag", lagPct: 40, expectedPages: 10, pages: 6, planPages: 20 }] },
    { id: "s3", circleId: "c2", reasons: [{ kind: "absence", count: 4 }, { kind: "planLag", lagPct: 50, expectedPages: 10, pages: 5, planPages: 20 }] }
  ];

  it("يميز أنواع الأسباب المعروفة فقط", () => {
    expect(isFollowUpReasonKind("absence")).toBe(true);
    expect(isFollowUpReasonKind("noRecite")).toBe(true);
    expect(isFollowUpReasonKind("planLag")).toBe(true);
    expect(isFollowUpReasonKind("")).toBe(false);
    expect(isFollowUpReasonKind("unknown")).toBe(false);
  });

  it("بلا تصفية يعيد الكل", () => {
    expect(filterFollowUpStudents(sample, {}).map((s) => s.id)).toEqual(["s1", "s2", "s3"]);
  });

  it("يصفّي حسب الحلقة", () => {
    expect(filterFollowUpStudents(sample, { circleId: "c1" }).map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(filterFollowUpStudents(sample, { circleId: "c2" }).map((s) => s.id)).toEqual(["s3"]);
    expect(filterFollowUpStudents(sample, { circleId: "c3" })).toEqual([]);
  });

  it("يصفّي حسب السبب", () => {
    expect(filterFollowUpStudents(sample, { reason: "absence" }).map((s) => s.id)).toEqual(["s1", "s3"]);
    expect(filterFollowUpStudents(sample, { reason: "noRecite" }).map((s) => s.id)).toEqual(["s2"]);
    expect(filterFollowUpStudents(sample, { reason: "planLag" }).map((s) => s.id)).toEqual(["s2", "s3"]);
  });

  it("يجمع التصفية بالحلقة والسبب معاً، ويتجاهل السبب غير المعروف", () => {
    expect(filterFollowUpStudents(sample, { circleId: "c1", reason: "planLag" }).map((s) => s.id)).toEqual(["s2"]);
    expect(filterFollowUpStudents(sample, { circleId: "c2", reason: "noRecite" })).toEqual([]);
    expect(filterFollowUpStudents(sample, { circleId: "c1", reason: "invalid" }).map((s) => s.id)).toEqual(["s1", "s2"]);
  });
});
