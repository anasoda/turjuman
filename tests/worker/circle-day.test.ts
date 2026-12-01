import { describe, expect, it } from "vitest";
import {
  calcMonthlyQuality,
  calcTeacherCommitmentPct,
  circleDayStatus,
  detectCircleInactivity,
  needsReminder,
  scheduledDatesInRange,
  sortMonthlyCircles,
  summarizeRecorderSplit
} from "../../shared/circle-day";

const base = { cancelled: false, scheduledDay: true as boolean | null, students: 10, recorded: 0 };

describe("حالة الحلقة في اليوم", () => {
  it("حصة ملغاة تغلب كل شيء", () => {
    expect(circleDayStatus({ ...base, cancelled: true, recorded: 5 })).toBe("cancelled");
  });

  it("يوم خارج الجدول بلا تسجيل ليس تقصيراً، ومع تسجيل يُعدّ عادياً", () => {
    expect(circleDayStatus({ ...base, scheduledDay: false })).toBe("off");
    expect(circleDayStatus({ ...base, scheduledDay: false, recorded: 3 })).toBe("partial");
  });

  it("حلقة بلا جدول مضبوط تُعامل كيوم حصة", () => {
    expect(circleDayStatus({ ...base, scheduledDay: null })).toBe("none");
  });

  it("لا تسجيل / جزئي / مكتمل", () => {
    expect(circleDayStatus(base)).toBe("none");
    expect(circleDayStatus({ ...base, recorded: 4 })).toBe("partial");
    expect(circleDayStatus({ ...base, recorded: 10 })).toBe("complete");
  });

  it("حلقة بلا طلاب لا تُنبَّه", () => {
    expect(circleDayStatus({ ...base, students: 0 })).toBe("empty");
  });

  it("التنبيه للحالتين الناقصتين فقط", () => {
    expect((["none", "partial"] as const).every(needsReminder)).toBe(true);
    expect((["complete", "empty", "off", "cancelled"] as const).some(needsReminder)).toBe(false);
  });
});

describe("إنجازات الشهر — الحصص وفصل المحفّظ عن الإدارة", () => {
  it("يحسب التواريخ المجدولة ويستبعد الإلغاءات", () => {
    // 2026-12-01 ثلاثاء (2)، 02 أربعاء (3)، 03 خميس (4)، 06 أحد (0)
    const dates = scheduledDatesInRange("2026-12-01", "2026-12-06", [0, 2, 4], ["2026-12-03"]);
    expect(dates).toEqual(["2026-12-01", "2026-12-06"]);
    expect(scheduledDatesInRange("2026-12-06", "2026-12-01", [0, 2, 4])).toEqual([]);
    expect(scheduledDatesInRange("2026-12-01", "2026-12-06", [])).toEqual([]);
  });

  it("يفصل حصص المحفّظين (الأساسي والمساعد) عن تسجيل الإدارة بعتبة 50%", () => {
    const teacherIds = new Set(["teacher-primary", "teacher-assistant"]);
    const split = summarizeRecorderSplit(
      [
        // يوم 1: 1 أساسي + 1 إدارة (50% تماماً) ← يُحسب حصة محفّظ
        { date: "2026-12-01", recordedBy: "teacher-primary" },
        { date: "2026-12-01", recordedBy: "admin-1" },
        // يوم 2: المساعد فقط ← يُحسب حصة محفّظ (لا إدارة)
        { date: "2026-12-02", recordedBy: "teacher-assistant" },
        { date: "2026-12-02", recordedBy: "teacher-assistant" },
        // يوم 3: 1 محفّظ + 2 إدارة (33%) ← يُحسب حصة إدارة
        { date: "2026-12-03", recordedBy: "teacher-primary" },
        { date: "2026-12-03", recordedBy: "admin-1" },
        { date: "2026-12-03", recordedBy: null }
      ],
      teacherIds
    );
    expect(split).toEqual({
      teacherSessions: 2,
      adminOnlySessions: 1,
      recordedSessions: 3,
      teacherRecords: 4,
      adminRecords: 3
    });
  });

  it("نسبة التزام المحفّظ لا تتجاوز 100% وتعيد null بلا جدول أو صفر حصص", () => {
    expect(calcTeacherCommitmentPct(5, 4, true)).toBe(100);
    expect(calcTeacherCommitmentPct(3, 4, true)).toBe(75);
    expect(calcTeacherCommitmentPct(2, 0, true)).toBeNull();
    expect(calcTeacherCommitmentPct(2, 4, false)).toBeNull();
  });
});

describe("إنجازات الشهر — كشف الانقطاع", () => {
  // 2026-12: 01 ثلاثاء (2)، 02 أربعاء (3)، 03 خميس (4)، 06 أحد (0)، 07 اثنين (1)
  const weekdays = [0, 1, 2, 3, 4]; // الأحد إلى الخميس

  it("يتنبه عند فوات حصتين مجدولتين متتاليتين حتى أمس فقط، ويستبعد الملغاة", () => {
    // آخر تسجيل الثلاثاء 01، واليوم الخميس 03 ← أمس الأربعاء 02 (حصة واحدة فائتة فقط، اليوم لا يُحتسب)
    expect(
      detectCircleInactivity({
        isCurrentMonth: true, month: "2026-12", today: "2026-12-03", students: 8,
        weekdays, cancellations: [], lastTeacherDate: "2026-12-01", alertNoReciteDays: 7
      })
    ).toEqual({ inactive: false, missedSessions: 1, daysSinceLastTeacher: 2 });

    // اليوم الجمعة 04 ← فاتت الأربعاء 02 والخميس 03 (حصتان) ← متوقفة
    expect(
      detectCircleInactivity({
        isCurrentMonth: true, month: "2026-12", today: "2026-12-04", students: 8,
        weekdays, cancellations: [], lastTeacherDate: "2026-12-01", alertNoReciteDays: 7
      })
    ).toEqual({ inactive: true, missedSessions: 2, daysSinceLastTeacher: 3 });

    // إذا أُلغيت حصة الخميس 03 ← حصة واحدة فائتة فقط ← غير متوقفة
    expect(
      detectCircleInactivity({
        isCurrentMonth: true, month: "2026-12", today: "2026-12-04", students: 8,
        weekdays, cancellations: ["2026-12-03"], lastTeacherDate: "2026-12-01", alertNoReciteDays: 7
      })
    ).toEqual({ inactive: false, missedSessions: 1, daysSinceLastTeacher: 3 });
  });

  it("لا يُظهر انقطاعاً للأشهر السابقة ولا لحلقة بلا طلاب", () => {
    expect(
      detectCircleInactivity({
        isCurrentMonth: false, month: "2026-11", today: "2026-12-10", students: 8,
        weekdays, cancellations: [], lastTeacherDate: null, alertNoReciteDays: 7
      }).inactive
    ).toBe(false);
    expect(
      detectCircleInactivity({
        isCurrentMonth: true, month: "2026-12", today: "2026-12-10", students: 0,
        weekdays, cancellations: [], lastTeacherDate: null, alertNoReciteDays: 7
      }).inactive
    ).toBe(false);
  });

  it("بديل الحلقة بلا جدول يعتمد على alertNoReciteDays", () => {
    expect(
      detectCircleInactivity({
        isCurrentMonth: true, month: "2026-12", today: "2026-12-10", students: 5,
        weekdays: [], cancellations: [], lastTeacherDate: "2026-12-04", alertNoReciteDays: 7
      })
    ).toEqual({ inactive: false, missedSessions: 0, daysSinceLastTeacher: 6 });

    expect(
      detectCircleInactivity({
        isCurrentMonth: true, month: "2026-12", today: "2026-12-10", students: 5,
        weekdays: [], cancellations: [], lastTeacherDate: "2026-12-03", alertNoReciteDays: 7
      })
    ).toEqual({ inactive: true, missedSessions: 0, daysSinceLastTeacher: 7 });

    // بلا أي تسجيل إطلاقاً: يعتمد على الأيام المنقضية من الشهر
    expect(
      detectCircleInactivity({
        isCurrentMonth: true, month: "2026-12", today: "2026-12-08", students: 5,
        weekdays: [], cancellations: [], lastTeacherDate: null, alertNoReciteDays: 7
      })
    ).toEqual({ inactive: true, missedSessions: 0, daysSinceLastTeacher: null });
  });
});

describe("إنجازات الشهر — مقاييس الجودة والترتيب", () => {
  it("يحسب نسب الحضور والغياب غير المعذور ومش حافظ", () => {
    // 6 حاضر + 1 متأخر + 1 مش حافظ = 8 حضروا من أصل 10 (1 غياب + 1 بعذر)
    expect(calcMonthlyQuality({ present: 6, late: 1, absent: 1, excused: 1, notMemorized: 1 })).toEqual({
      totalRecords: 10,
      attended: 8,
      attendancePct: 80,
      absencePct: 10,
      notMemorizedPct: 13
    });
    expect(calcMonthlyQuality({ present: 0, late: 0, absent: 0, excused: 0, notMemorized: 0 })).toEqual({
      totalRecords: 0,
      attended: 0,
      attendancePct: null,
      absencePct: null,
      notMemorizedPct: null
    });
  });

  it("يرتّب حسب الالتزام (الأقل والمتوقف أولاً) وحسب الحفظ والحضور والخطة", () => {
    const sample = [
      { name: "حلقة أ", students: 10, inactive: false, teacherCommitmentPct: 90, hifzPages: 50, attendancePct: 85, planPct: 70 },
      { name: "حلقة ب", students: 10, inactive: true, teacherCommitmentPct: 40, hifzPages: 20, attendancePct: 95, planPct: 90 },
      { name: "حلقة ج", students: 10, inactive: false, teacherCommitmentPct: 50, hifzPages: 80, attendancePct: null, planPct: null },
      { name: "حلقة د", students: 10, inactive: false, teacherCommitmentPct: null, hifzPages: 30, attendancePct: 60, planPct: 100 },
      { name: "حلقة فارغة", students: 0, inactive: false, teacherCommitmentPct: 0, hifzPages: 0, attendancePct: null, planPct: null }
    ];

    expect(sortMonthlyCircles(sample, "commitment").map((x) => x.name)).toEqual([
      "حلقة ب", "حلقة ج", "حلقة أ", "حلقة د", "حلقة فارغة"
    ]);
    expect(sortMonthlyCircles(sample, "hifz").map((x) => x.name)).toEqual([
      "حلقة ج", "حلقة أ", "حلقة د", "حلقة ب", "حلقة فارغة"
    ]);
    expect(sortMonthlyCircles(sample, "attendance").map((x) => x.name)).toEqual([
      "حلقة ب", "حلقة أ", "حلقة د", "حلقة ج", "حلقة فارغة"
    ]);
    expect(sortMonthlyCircles(sample, "plan").map((x) => x.name)).toEqual([
      "حلقة د", "حلقة ب", "حلقة أ", "حلقة ج", "حلقة فارغة"
    ]);
  });
});
