/** قيمة خاصة لعرض كل حلقات المعلّم معاً (للقوائم فقط، لا للتسميع ولا للكشف الشهري). */
export const ALL_CIRCLES = "all";

export interface PickableCircle {
  id: string;
  active: boolean;
  primaryTeacherId: string | null;
  assistantTeacherId: string | null;
}

/**
 * الحلقة المعروضة في شاشة تخص حلقة واحدة. الأولوية:
 * 1) ما في الرابط (?circle=) إن كان صالحاً، 2) آخر حلقة اختارها المستخدم (محفوظة على الجهاز)،
 * 3) في القوائم (allowAll) «كل حلقاتي» إن كان له أكثر من حلقة، 4) حلقته هو (أساسياً أو مساعداً)، 5) أول حلقة فعّالة.
 * قيمة غير صالحة (حلقة حُذفت أو لم تعد له) تُهمَل ولا تُظهر شاشة فارغة.
 */
export function resolveActiveCircle(input: {
  url: string;
  stored: string;
  circles: PickableCircle[];
  userId: string;
  allowAll?: boolean;
}): string {
  const active = input.circles.filter((c) => c.active);
  const valid = (id: string) => !!id && (active.some((c) => c.id === id) || (!!input.allowAll && id === ALL_CIRCLES));
  if (valid(input.url)) return input.url;
  if (valid(input.stored)) return input.stored;
  if (input.allowAll && active.length > 1) return ALL_CIRCLES;
  const mine = active.find((c) => c.primaryTeacherId === input.userId || c.assistantTeacherId === input.userId);
  return mine?.id ?? active[0]?.id ?? "";
}
