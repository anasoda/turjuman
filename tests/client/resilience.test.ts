import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => store.set(k, v),
  removeItem: (k: string) => store.delete(k)
});
vi.stubGlobal("window", {
  location: { href: "http://localhost/?center=c1" },
  history: { replaceState() {} },
  dispatchEvent() {},
  addEventListener() {}
});
vi.stubGlobal("document", { addEventListener() {} });
vi.stubGlobal("navigator", { onLine: true });

const { api, ApiError, REQUEST_TIMEOUT_MS, setApiUser, flushNow, isQueued, clearLocalData, syncOfflineData } = await import("../../src/lib/api");
const { outboxAll, outboxDelete, getSyncState } = await import("../../src/lib/offline");

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** يحاكي طلباً معلّقاً لا يرد حتى يُلغى عبر AbortSignal. */
function stalledFetch() {
  return vi.fn((_path: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal;
    if (!signal) return;
    if (signal.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
  }));
}

beforeEach(async () => {
  vi.useRealTimers();
  vi.stubGlobal("navigator", { onLine: true });
  await clearLocalData();
  for (const item of await outboxAll()) {
    await outboxDelete(item.id!);
  }
  setApiUser("u-res");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("مرونة التطبيق عند ضعف الإنترنت", () => {
  it("مهلة الطلب ~12 ثانية وتلغي المؤقّت في finally عند النجاح", async () => {
    expect(REQUEST_TIMEOUT_MS).toBe(12_000);
    const clearSpy = vi.spyOn(globalThis, "clearTimeout");
    vi.stubGlobal("fetch", vi.fn(async (_path: string, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return json(200, { ok: true });
    }));
    expect(await api("/api/prayer")).toEqual({ ok: true });
    expect(clearSpy).toHaveBeenCalled();
  });

  it("طلب GET البطيء يُلغى بعد المهلة ويعود فوراً للنسخة المخزّنة", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json(200, { students: [{ id: "s1" }] })));
    expect(await api("/api/students")).toEqual({ students: [{ id: "s1" }] });

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const fetchMock = stalledFetch();
    vi.stubGlobal("fetch", fetchMock);

    const pending = api("/api/students");
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    vi.useRealTimers();
    expect(await pending).toEqual({ students: [{ id: "s1" }] });
    expect(getSyncState().online).toBe(false);
    expect(getSyncState().servedFromCache).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("طلب GET بلا كاش يرمي ApiError برمز 0 عند انتهاء المهلة", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal("fetch", stalledFetch());

    const pending = api("/api/uncached-endpoint");
    const assertion = expect(pending).rejects.toSatisfy((err: unknown) => err instanceof ApiError && err.status === 0);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    vi.useRealTimers();
    await assertion;
  });

  it("كتابة ميدانية بطيئة تُلغى بعد المهلة وتُحفظ في صندوق الصادر", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal("fetch", stalledFetch());

    const pending = api("/api/daily", {
      method: "POST",
      body: { studentId: "s1", date: "2026-09-27", attendance: "absent" }
    });
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    vi.useRealTimers();
    const res = await pending;
    expect(isQueued(res)).toBe(true);
    expect(getSyncState().online).toBe(false);
    expect(getSyncState().pending).toBe(1);
    expect((await outboxAll()).map((i) => i.path)).toEqual(["/api/daily"]);
  });

  it("إرسال صندوق الصادر البطيء يُلغى بعد المهلة ويُبقي السجل معلّقاً", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await api("/api/daily", { body: { studentId: "s1", date: "2026-09-27", attendance: "absent" } });
    expect(getSyncState().pending).toBe(1);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal("fetch", stalledFetch());
    const flushing = flushNow();
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    vi.useRealTimers();
    await flushing;

    const items = await outboxAll();
    expect(items).toHaveLength(1);
    expect(items[0].stalled).toBeTruthy();
    expect(getSyncState().online).toBe(false);
  });

  it("مزامنة ولي الأمر تخزّن بطاقة المتابعة (أسبوع/شهر) والحصص الملغاة وتخدمها دون إنترنت", async () => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (path: string) => {
      fetched.push(path);
      if (path === "/api/auth/me") return json(200, { user: { id: "u-res", role: "guardian" }, center: { id: "obai-01" } });
      if (path === "/api/guardians/children") return json(200, { children: [{ id: "kid1" }, { id: "kid2" }] });
      if (path === "/api/cancellations/mine") return json(200, { cancellations: [{ id: "can1", circleName: "حلقة النور", date: "2026-09-28", reason: "صيانة", students: ["أحمد"] }] });
      if (path.startsWith("/api/portal/card?")) {
        const url = new URL(path, "https://local.invalid");
        return json(200, {
          student: { id: url.searchParams.get("studentId"), name: "أحمد", circleName: "حلقة النور" },
          period: url.searchParams.get("period"),
          pages: 5
        });
      }
      return json(200, { ok: true });
    }));

    expect(await syncOfflineData("guardian", "2026-09-27")).toBeGreaterThan(0);

    expect(fetched).toContain("/api/cancellations/mine");
    expect(fetched).toContain("/api/portal/card?period=week&studentId=kid1");
    expect(fetched).toContain("/api/portal/card?period=month&studentId=kid1");
    expect(fetched).toContain("/api/portal/card?period=week&studentId=kid2");
    expect(fetched).toContain("/api/portal/card?period=month&studentId=kid2");

    // عند انقطاع الشبكة تُقرأ بطاقة المتابعة والحصص الملغاة من الكاش المحلي
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    expect(await api("/api/cancellations/mine")).toEqual({
      cancellations: [{ id: "can1", circleName: "حلقة النور", date: "2026-09-28", reason: "صيانة", students: ["أحمد"] }]
    });
    expect(await api("/api/portal/card?period=week&studentId=kid1")).toMatchObject({
      student: { id: "kid1" },
      period: "week",
      pages: 5
    });
    expect(await api("/api/portal/card?period=month&studentId=kid2")).toMatchObject({
      student: { id: "kid2" },
      period: "month",
      pages: 5
    });
    expect(getSyncState().servedFromCache).toBe(true);
  });

  it("معاينة لوحة اليوم دون إنترنت تحتفظ بالمطلوب في اللقاء القادم وملاحظته", async () => {
    const { overlayPending } = await import("../../src/lib/offline-view");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await api("/api/daily", {
      method: "POST",
      body: {
        studentId: "st1",
        date: "2026-12-01",
        attendance: "present",
        from: { surah: 78, ayah: 1 },
        to: { surah: 78, ayah: 15 },
        grade: "ممتاز",
        review: null,
        next: {
          memorize: { from: { surah: 78, ayah: 16 }, to: { surah: 78, ayah: 30 } },
          review: { from: { surah: 114, ayah: 1 }, to: { surah: 113, ayah: 5 } },
          note: "التحضير جيداً"
        },
        note: ""
      }
    });
    const overlaid = await overlayPending("/api/daily/board?date=2026-12-01&circleId=c1", {
      rows: [{ student: { id: "st1", direction: "descending", lastSurah: 79, lastAyah: 46, nextStart: { surah: 78, ayah: 1 }, reviewNext: null, reviewLast: null }, record: null }]
    }, "u-res");
    const rec = overlaid.rows[0].record as Record<string, unknown>;
    expect(rec.pending).toBe(true);
    expect(rec.nextMemorizeFromSurah).toBe(78);
    expect(rec.nextMemorizeFromAyah).toBe(16);
    expect(rec.nextMemorizeToSurah).toBe(78);
    expect(rec.nextMemorizeToAyah).toBe(30);
    expect(rec.nextReviewFromSurah).toBe(114);
    expect(rec.nextReviewToSurah).toBe(113);
    expect(rec.nextNote).toBe("التحضير جيداً");
  });
});
