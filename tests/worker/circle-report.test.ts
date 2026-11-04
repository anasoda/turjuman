import { describe, expect, it } from "vitest";
import { CLOSING_DUA, dailyReportText, dayHeading, monthOfDate, pagesAr, periodReportText, quranRangeText, sardRangeText, shortName, summarizePeriod, weekOf, type ReportRecord, type ReportStudent } from "../../shared/circle-report";

const rec = (studentId: string, date: string, attendance: string, hifz?: [number, number, number, number], review?: [number, number, number, number], reviewGeneral = false): ReportRecord => ({
  studentId, date, attendance,
  fromSurah: hifz?.[0] ?? null, fromAyah: hifz?.[1] ?? null, toSurah: hifz?.[2] ?? null, toAyah: hifz?.[3] ?? null,
  reviewFromSurah: review?.[0] ?? null, reviewFromAyah: review?.[1] ?? null, reviewToSurah: review?.[2] ?? null, reviewToAyah: review?.[3] ?? null,
  reviewGeneral
});

describe("shortName", () => {
  it("keeps first and family names", () => {
    expect(shortName("أسامة محمد خليل خلف")).toBe("أسامة خلف");
    expect(shortName("محمد الوحيدي")).toBe("محمد الوحيدي");
  });
  it("handles compound first and family names", () => {
    expect(shortName("هشام أحمد محمود أبو راس")).toBe("هشام أبو راس");
    expect(shortName("عبد الله محمد سالم عبد العال")).toBe("عبد الله عبد العال");
    expect(shortName("عبد الرحمن خالد أبو الكاس")).toBe("عبد الرحمن أبو الكاس");
    expect(shortName("عبد الرحمن أبو راس")).toBe("عبد الرحمن أبو راس");
    expect(shortName("  فلاح   سمير جبر ")).toBe("فلاح جبر");
  });
});

describe("quranRangeText", () => {
  it("formats a passage, the surah end, a whole surah and one ayah", () => {
    expect(quranRangeText({ surah: 26, ayah: 40 }, { surah: 26, ayah: 111 })).toBe("سورة الشعراء (40 - 111)");
    expect(quranRangeText({ surah: 47, ayah: 35 }, { surah: 47, ayah: 38 })).toBe("سورة محمد (35 - آخرها)");
    expect(quranRangeText({ surah: 63, ayah: 1 }, { surah: 63, ayah: 11 })).toBe("سورة المنافقون كاملة");
    expect(quranRangeText({ surah: 48, ayah: 29 }, { surah: 48, ayah: 29 })).toBe("سورة الفتح (29)");
  });
  it("joins surahs in either direction, whole middle surahs included", () => {
    expect(quranRangeText({ surah: 52, ayah: 32 }, { surah: 51, ayah: 35 })).toBe("سورة الطور (32 - آخرها) + الذاريات (1 - 35)");
    expect(quranRangeText({ surah: 45, ayah: 23 }, { surah: 43, ayah: 23 })).toBe("سورة الجاثية (23 - آخرها) + الدخان كاملة + الزخرف (1 - 23)");
    expect(quranRangeText({ surah: 25, ayah: 68 }, { surah: 26, ayah: 39 })).toBe("سورة الفرقان (68 - آخرها) + الشعراء (1 - 39)");
  });
});

const students: ReportStudent[] = [
  { id: "u", name: "أسامة محمد خلف", direction: "descending" },
  { id: "m", name: "محمد المملوك", direction: "descending" },
  { id: "i", name: "إبراهيم البطش", direction: "descending" },
  { id: "s", name: "مسلمة خلف", direction: "descending" },
  { id: "w", name: "محمد الوحيدي", direction: "descending" },
  { id: "f", name: "فلاح جبر", direction: "descending" },
  { id: "e", name: "رزق العرابيد", direction: "descending" }
];

describe("dailyReportText", () => {
  it("matches the teacher's daily layout", () => {
    const records = [
      rec("u", "2026-11-03", "present", [26, 40, 26, 111]),
      rec("m", "2026-11-03", "late", [48, 1, 48, 9], [49, 1, 49, 18]),
      rec("i", "2026-11-03", "present", undefined, [16, 1, 17, 111], true),
      rec("s", "2026-11-03", "not_memorized"),
      rec("w", "2026-11-03", "absent"),
      rec("e", "2026-11-03", "excused")
    ];
    const tests = [{ studentId: "i", date: "2026-11-03", rangeText: "الجزء 14", score: 80, passed: 1 }];
    const { text, missing } = dailyReportText("2026-11-03", students, records, tests, false);
    expect(text).toBe([
      "*تقرير التسميع اليومي*",
      "🗓️ الثلاثاء — 3 / 11 / 2026",
      "",
      "▪️ *أسامة خلف*: سورة الشعراء (40 - 111)",
      "▪️ *محمد المملوك*: سورة الفتح (1 - 9) + مراجعة سورة الحجرات كاملة",
      "▪️ *إبراهيم البطش*: مراجعة + اختبار الجزء 14 📝 — النتيجة: 80%",
      "",
      "🟡 *مأذون بعذر*: رزق العرابيد",
      "⚠️ *لم يسمّع*: مسلمة خلف",
      "❌ *الغياب*: محمد الوحيدي"
    ].join("\n"));
    expect(missing).toEqual(["فلاح جبر"]);
  });
  it("writes a failed test and the optional closing dua", () => {
    const { text } = dailyReportText("2026-11-02", students.slice(0, 1), [rec("u", "2026-11-02", "not_memorized")], [{ studentId: "u", date: "2026-11-02", rangeText: "الجزء 19", score: 60, passed: 0 }], true);
    expect(text).toContain("▪️ *أسامة خلف*: اختبار الجزء 19 📝 — غير مجاز");
    expect(text).not.toContain("لم يسمّع");
    expect(text.endsWith(CLOSING_DUA)).toBe(true);
  });
});

describe("period reports", () => {
  const records = [
    rec("u", "2026-10-24", "present", [26, 1, 26, 39]),
    rec("u", "2026-10-25", "present", [26, 30, 26, 60], [25, 1, 25, 20]),
    rec("u", "2026-10-26", "not_memorized"),
    rec("m", "2026-10-24", "absent"),
    rec("m", "2026-10-25", "present", undefined, [16, 1, 16, 50], true),
    rec("m", "2026-10-26", "excused"),
    rec("i", "2026-10-24", "present", [79, 1, 78, 40]),
    rec("i", "2026-10-25", "present", [77, 1, 77, 10]),
    rec("i", "2026-10-26", "present", [77, 11, 77, 20]),
    rec("i", "2026-10-27", "present", [77, 21, 77, 30]),
    rec("w", "2026-10-26", "present", [46, 6, 46, 14]),
    rec("w", "2026-10-27", "present", [47, 1, 47, 11])
  ];
  const tests = [{ studentId: "m", date: "2026-10-25", rangeText: "الجزء 27", score: 91, passed: 1 }];
  const sards = [{ studentId: "i", date: "2026-10-27", stage: "final", fromSurah: 114, fromAyah: 6, toSurah: 78, toAyah: 1, score: 96, band: "ممتاز" }];
  const plans = [{ studentId: "u", memorizePages: 20, reviewPages: 0 }];
  const trio = [students[0], students[1], students[2], students[4]];

  it("summarizes attendance, merged hifz passages, juz, plans, sard and tests", () => {
    const { sessionDays, rows } = summarizePeriod(trio, records, tests, sards, plans);
    expect(sessionDays).toBe(4);
    expect(rows[0]).toMatchObject({ name: "أسامة خلف", attended: 3, notMemorized: 1, hifzRanges: ["سورة الشعراء (1 - 60)"], planPages: 20, juzDone: 0 });
    expect(rows[1]).toMatchObject({ attended: 1, absent: 1, excused: 1, hifzPages: 0, hifzRanges: [], tests: [{ rangeText: "الجزء 27" }] });
    expect(rows[1].reviewPages).toBeGreaterThan(0);
    expect(rows[2]).toMatchObject({
      juzDone: 1, juzTotal: 1, sards: [{ score: 96 }],
      hifzRanges: ["سورة النازعات كاملة + النبأ كاملة + المرسلات (1 - 30)"]
    });
    expect(rows[3]).toMatchObject({ juzDone: 0, hifzRanges: ["سورة الأحقاف (6 - 14)", "سورة محمد (1 - 11)"] });
  });

  it("renders stars, plan percentage, absences, juz, sard and tests", () => {
    const text = periodReportText({ title: "التقرير الأسبوعي للحلقة", heading: weekOf("2026-10-27").heading, planLabel: "من خطة الشهر", students: trio, records, tests, sards, plans, withDua: false });
    const lines = text.split("\n");
    expect(lines.slice(0, 3)).toEqual(["*التقرير الأسبوعي للحلقة*", "🗓️ من السبت 24/10 إلى الخميس 29/10/2026", "أيام التسميع: 4"]);
    expect(text).toContain("🌟 *الأكثر حفظاً*: إبراهيم البطش (");
    expect(text).toContain("🌟 *الأكثر التزاماً* (حضر وسمّع كل الأيام): إبراهيم البطش");
    expect(text).toMatch(/الحفظ: \d+ صفحات \(\d+% من خطة الشهر\) — سورة الشعراء \(1 - 60\)/);
    expect(text).toContain("▪️ *محمد المملوك* — حضر 1 من 4\nالحفظ: لا يوجد\nالمراجعة: ");
    expect(text).toContain("غياب: يوم واحد · بعذر: يوم واحد");
    expect(text).toContain("📗 أتمّ جزءاً واحداً (مجموع محفوظه: جزءاً واحداً)");
    expect(text).toContain("🎙️ سرد الجزء 30 — الدرجة 96 (ممتاز)");
    expect(text).toContain("📝 اختبار الجزء 27 — النتيجة: 91%");
  });

  it("names sard ranges by juz when they match juz boundaries", () => {
    expect(sardRangeText({ surah: 67, ayah: 1 }, { surah: 77, ayah: 50 })).toBe("الجزء 29");
    expect(sardRangeText({ surah: 67, ayah: 1 }, { surah: 114, ayah: 6 })).toBe("الأجزاء 29–30");
    expect(sardRangeText({ surah: 67, ayah: 1 }, { surah: 67, ayah: 30 })).toBe("سورة الملك كاملة");
    expect(sardRangeText({ surah: 1, ayah: 1 }, { surah: 2, ayah: 10 })).toBe("من سورة الفاتحة إلى سورة البقرة");
  });
});

describe("dates", () => {
  it("builds day headings, Saturday weeks and months", () => {
    expect(dayHeading("2026-11-01")).toBe("الأحد — 1 / 11 / 2026");
    expect(weekOf("2026-10-24")).toMatchObject({ from: "2026-10-24", to: "2026-10-30" });
    expect(weekOf("2026-10-30")).toMatchObject({ from: "2026-10-24", to: "2026-10-30" });
    expect(weekOf("2026-10-31").from).toBe("2026-10-31");
    expect(monthOfDate("2026-02-10")).toEqual({ from: "2026-02-01", to: "2026-02-28", heading: "شهر 2 / 2026" });
  });
  it("pluralizes pages", () => {
    expect([0, 1, 2, 5, 12].map(pagesAr)).toEqual(["لا يوجد", "صفحة واحدة", "صفحتان", "5 صفحات", "12 صفحة"]);
  });
});
