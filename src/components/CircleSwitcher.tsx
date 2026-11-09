import { ALL_CIRCLES } from "../lib/active-circle";
import type { Circle } from "../lib/types";

/**
 * مبدّل الحلقات لمن يتعامل مع أكثر من حلقة: أزرار ظاهرة بعدد طلاب كل حلقة بدل قائمة منسدلة مخفية.
 * لا يظهر إن كانت حلقة واحدة. فوق ست حلقات (الإدارة) تعود قائمة منسدلة كي لا يطول الشريط.
 */
export function CircleSwitcher({ circles, value, onChange, allLabel }: {
  circles: Circle[];
  value: string;
  onChange: (id: string) => void;
  /** نص زر «الكل» للقوائم؛ يُحذف في الشاشات التي تخص حلقة واحدة. */
  allLabel?: string;
}) {
  if (circles.length < 2) return null;
  if (circles.length > 6) {
    return (
      <select className="input circle-select" value={value} onChange={(e) => onChange(e.target.value)} aria-label="الحلقة">
        {allLabel && <option value={ALL_CIRCLES}>{allLabel}</option>}
        {circles.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.studentCount})</option>)}
      </select>
    );
  }
  return (
    <div className="tabs circle-switch" role="group" aria-label="الحلقة">
      {allLabel && <button type="button" aria-pressed={value === ALL_CIRCLES} onClick={() => onChange(ALL_CIRCLES)}>{allLabel}</button>}
      {circles.map((c) => (
        <button key={c.id} type="button" aria-pressed={value === c.id} onClick={() => onChange(c.id)}>
          {c.name}<span className="n">{c.studentCount}</span>
        </button>
      ))}
    </div>
  );
}
