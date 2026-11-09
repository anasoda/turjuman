import { useCallback, useEffect } from "react";
import { ALL_CIRCLES, resolveActiveCircle } from "@shared/active-circle";
import { useUrlState } from "./hooks";
import type { Circle } from "./types";

export { ALL_CIRCLES };

const keyOf = (userId: string) => `turjuman.circle.${userId}`;

function readStored(userId: string): string {
  try { return localStorage.getItem(keyOf(userId)) ?? ""; } catch { return ""; }
}
function writeStored(userId: string, id: string) {
  try { localStorage.setItem(keyOf(userId), id); } catch { /* التخزين غير متاح: يبقى الاختيار في الرابط فقط */ }
}

/**
 * الحلقة النشطة المشتركة بين شاشات المعلّم (التسميع، الكشف، طلابي).
 * تُحفظ على الجهاز لكل مستخدم، فاختيارها مرة واحدة يبقى عند التنقل بين الشاشات وبعد إعادة الفتح،
 * ويُقدَّم عليها الرابط (?circle=) كي تفتح اختصارات الرئيسية الحلقة المقصودة مباشرة.
 * `allowAll`: تسمح بقيمة «كل الحلقات» (للقوائم) دون أن تُحفظ، فلا تُفقد الحلقة المختارة في التسميع.
 */
export function useActiveCircle(circles: Circle[] | undefined, userId: string, allowAll = false) {
  const [url, setUrl] = useUrlState("circle");
  // قبل وصول قائمة الحلقات يُستعمل ما في الرابط كما كان، كي لا يتأخر جلب اللوحة
  const circleId = circles ? resolveActiveCircle({ url, stored: readStored(userId), circles, userId, allowAll }) : url;
  const active = (circles ?? []).filter((c) => c.active);

  // رابط صالح (من اختصار الرئيسية مثلاً) يصير الحلقة المحفوظة
  useEffect(() => {
    if (circles && url && url !== ALL_CIRCLES && url === circleId) writeStored(userId, url);
  }, [circles, url, circleId, userId]);

  const setCircleId = useCallback((id: string) => {
    if (id !== ALL_CIRCLES) writeStored(userId, id);
    setUrl(id);
  }, [userId, setUrl]);

  return { circleId, setCircleId, active };
}
