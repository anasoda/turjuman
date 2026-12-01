import { useEffect, useState } from "react";
import { CancellationNotices } from "../components/CancellationNotices";
import { Link, useSearchParams } from "react-router-dom";
import { ROLE_LABELS } from "@shared/constants";
import { useFetch } from "../lib/hooks";
import { todayIso } from "../lib/format";
import { useMe } from "../lib/session";
import type { Circle, GuardianChild } from "../lib/types";
import { StudentPortal } from "./StudentPortal";
import { ScheduleCard } from "./ScheduleAbsence";
import { PrayerCard } from "../components/PrayerCard";
import { AttentionCard } from "./Attention";
import { Icons, useAction } from "../components/ui";
import { enablePush, pushSupported, restorePush } from "../lib/push";
import type { PrayerDay } from "@shared/prayer";

/** بطاقة الصلاة في أعلى الرئيسية؛ وإن لم تُرفع المواعيد بعد يُنبَّه المدير مع رابط الرفع. */
function PrayerSection() {
  const { user } = useMe();
  const { data, loading } = useFetch<{ days: PrayerDay[] }>("/api/prayer");
  if (data?.days.length) return <PrayerCard days={data.days} />;
  if (loading || user.role !== "admin") return null;
  return (
    <Link className="card row-card setup" to="/app/prayer">
      <span className="ico-badge gold" aria-hidden="true">{Icons.moon}</span>
      <span className="grow"><b>أضف مواعيد الصلاة</b><small>ارفع ملف CSV لتظهر «الصلاة القادمة» هنا وفي الصفحة الرئيسية للزوار</small></span>
      <span className="chev" aria-hidden="true">‹</span>
    </Link>
  );
}

const hijri = new Intl.DateTimeFormat("ar-SA-u-ca-islamic-umalqura-nu-latn", { day: "numeric", month: "long", year: "numeric" });
const greg = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { weekday: "long", day: "numeric", month: "long" });

/** بطاقة الترحيب: تحية بحسب الوقت + التاريخ الهجري والميلادي. */
function Welcome() {
  const { user, settings } = useMe();
  const h = new Date().getHours();
  const hello = h < 12 ? "صباح الخير" : "طاب مساؤك";
  const now = new Date();
  return (
    <section className="welcome">
      <small>{hello} 🌿</small>
      <h1>{user.displayName}</h1>
      <small>{ROLE_LABELS[user.role]}</small>
      <div className="dates"><span>{hijri.format(new Date(now.getTime() + (settings.hijriOffset ?? 0) * 86_400_000))}</span><span>{greg.format(now)}</span></div>
    </section>
  );
}

type TileColor = "" | "primary" | "gold" | "teal" | "sky" | "rose" | "plum" | "amber";
function Tile({ to, icon, title, sub, color = "" }: { to: string; icon: React.ReactNode; title: string; sub: string; color?: TileColor }) {
  return (
    <Link className={`tile ${color}`} to={to}>
      <span className="ico" aria-hidden="true">{icon}</span>
      <b>{title}</b>
      <small>{sub}</small>
    </Link>
  );
}

/** الرئيسية بحسب الدور. */
export function Dashboard() {
  const { user } = useMe();
  return (
    <main className="page">
      <Welcome />
      <PrayerSection />
      {user.role === "student" ? <StudentPortal /> : user.role === "guardian" ? <GuardianHome /> : user.role === "teacher" ? <TeacherHome /> : <StaffHome />}
    </main>
  );
}

/** بطاقة في رئيسية ولي الأمر لتفعيل تنبيهات الهاتف بضغطة واحدة. */
function GuardianPushCard() {
  const [state, setState] = useState<"loading" | "off" | "on" | "denied">("loading");
  const [dismissed, setDismissed] = useState(false);
  const { busy, run } = useAction();

  useEffect(() => {
    if (!pushSupported()) { setState("on"); return; }
    if (Notification.permission === "denied") { setState("denied"); return; }
    void restorePush().then((ok) => setState(ok ? "on" : "off")).catch(() => setState("off"));
  }, []);

  if (dismissed || state === "loading" || state === "on") return null;

  const activate = async () => {
    const ok = await run(async () => {
      await enablePush();
    }, "فُعّلت تنبيهات الهاتف");
    if (ok) setState("on");
    else if (Notification.permission === "denied") setState("denied");
  };

  return (
    <section className="card setup push-card">
      <button type="button" className="push-card-close" aria-label="إخفاء" onClick={() => setDismissed(true)}>×</button>
      <div className="push-card-head">
        <span className="ico-badge gold" aria-hidden="true">{Icons.megaphone}</span>
        <div className="grow">
          <b>{state === "denied" ? "تنبيهات الهاتف موقوفة" : "فعّل تنبيهات الهاتف"}</b>
          <small className="muted">
            {state === "denied"
              ? "اسمح للتطبيق بالإشعارات من إعدادات المتصفح لتصلك رسائل المحفّظ ونتائج الاختبارات."
              : "لتصلك رسائل المحفّظ ونتائج الاختبارات وإلغاء الحصص فور حدوثها."}
          </small>
        </div>
      </div>
      {state === "off" && (
        <button type="button" className="btn gold small" disabled={busy} onClick={() => void activate()}>
          {busy ? "جارٍ التفعيل…" : "تفعيل التنبيهات"}
        </button>
      )}
    </section>
  );
}

/** بوابة ولي الأمر: تبويب لكل ابن، وبداخله بوابة الطالب نفسها. */
function GuardianHome() {
  const [searchParams] = useSearchParams();
  const { data, error, loading } = useFetch<{ children: GuardianChild[] }>("/api/guardians/children");
  const [picked, setPicked] = useState("");
  if (error) return <div className="error-box">{error}</div>;
  if (loading) return <p className="muted">جارٍ التحميل…</p>;
  const kids = data?.children ?? [];
  if (!kids.length) {
    return (
      <>
        <GuardianPushCard />
        <section className="card">
          <h3>لا أبناء مرتبطون بحسابك</h3>
          <p className="muted" style={{ margin: 0 }}>راجع إدارة المركز لربط أبنائك بحسابك.</p>
        </section>
      </>
    );
  }
  const wanted = picked || searchParams.get("studentId") || "";
  const current = kids.some((k) => k.id === wanted) ? wanted : kids[0].id;
  return (
    <>
      <GuardianPushCard />
      {kids.length > 1 && (
        <div className="tabs" role="tablist" aria-label="الأبناء">
          {kids.map((k) => (
            <button key={k.id} type="button" aria-pressed={k.id === current} onClick={() => setPicked(k.id)}>{k.name.split(" ")[0]}</button>
          ))}
        </div>
      )}
      <CancellationNotices studentName={kids.find((k) => k.id === current)?.name} />
      <StudentPortal key={current} studentId={current} />
    </>
  );
}

function StaffHome() {
  const { user } = useMe();
  const manage = user.role === "admin" || user.role === "secretary";
  const stageManager = user.role === "stage_manager"; // §15.3: طلاب مرحلته وحضور معلّميها
  const students = useFetch<{ total: number }>("/api/students?pageSize=1");
  const circles = useFetch<{ circles: Circle[] }>("/api/circles");
  const staff = useFetch<{ staff: { role: string }[] }>(manage ? "/api/staff" : null);
  const activeCircles = circles.data?.circles.filter((c) => c.active).length;
  const teachers = staff.data?.staff.filter((s) => s.role === "teacher").length;
  const nStudents = students.data?.total;
  const loaded = teachers !== undefined && activeCircles !== undefined && nStudents !== undefined;
  const needsSetup = manage && loaded && (!teachers || !activeCircles || !nStudents);

  return (
    <>
      <div className="stats">
        <div className="card stat"><b>{nStudents ?? "—"}</b><small>{stageManager ? "طلاب مرحلتي" : "الطلاب"}</small></div>
        <div className="card stat"><b>{activeCircles ?? "—"}</b><small>الحلقات النشطة</small></div>
        {manage && <div className="card stat"><b>{teachers ?? "—"}</b><small>المعلّمون</small></div>}
      </div>

      {!needsSetup && user.role !== "exam_committee" && <AttentionCard />}

      {needsSetup && (
        <section className="card setup">
          <h2>ابدأ تجهيز المركز</h2>
          <p className="muted" style={{ margin: 0 }}>ثلاث خطوات ليصبح المركز جاهزاً للعمل:</p>
          <ol className="steps">
            <li className={teachers ? "done" : ""}><span>أضف المعلّمين والمعلّمات</span>{!teachers && <Link className="btn small" to="/app/staff?new=1">إضافة</Link>}</li>
            <li className={activeCircles ? "done" : ""}><span>أنشئ الحلقات وعيّن لكل حلقة معلّمها</span>{!activeCircles && <Link className="btn small" to="/app/circles?new=1">إضافة</Link>}</li>
            <li className={nStudents ? "done" : ""}><span>سجّل الطلاب في حلقاتهم</span>{!nStudents && <Link className="btn small" to="/app/students?new=1">إضافة</Link>}</li>
          </ol>
        </section>
      )}

      <h2 className="section-title">اختصارات</h2>
      <div className="tiles">
        {(manage || stageManager) && <Tile to="/app/students?new=1" icon={Icons.userPlus} title="إضافة طالب" sub="تسجيل طالب جديد وإنشاء حسابه" color="primary" />}
        {manage && <Tile to="/app/circles?new=1" icon={Icons.plus} title="إضافة حلقة" sub="حلقة جديدة بمعلّمها" />}
        {manage && <Tile to="/app/staff?new=1" icon={Icons.staff} title="إضافة معلّم" sub="حساب للمعلّم أو الكادر" color="teal" />}
        {(manage || stageManager) && <Tile to="/app/daily" icon={Icons.check} title="التسميع اليومي" sub="الحضور والتسميع" color="gold" />}
        {(manage || stageManager) && <Tile to="/app/circle-day" icon={Icons.chart} title="متابعة الحلقات" sub="سير التسجيل اليومي وتنبيه المحفّظ" color="sky" />}
        {stageManager && <Tile to="/app/staff-attendance" icon={Icons.calendar} title="حضور المعلمين" sub="تسجيل حضور معلّمي مرحلتي" color="teal" />}
        <Tile to="/app/reports" icon={Icons.clipboard} title="الكشف الشهري" sub="الإنجاز مقابل الخطة" color="sky" />
        <Tile to="/app/tests" icon={Icons.award} title="الاختبارات" sub="التجريبية والرسمية" color="plum" />
        <Tile to="/app/sard" icon={Icons.mic} title="السرد" sub="سجلات السرد والدرجات" color="amber" />
        <Tile to="/app/insights" icon={Icons.chart} title="الإحصاءات" sub="رسوم وتقارير وتصدير" color="rose" />
        {manage && <Tile to="/app/announcements" icon={Icons.megaphone} title="رسالة للأهالي" sub="إعلان للطلاب أو الكادر" color="teal" />}
      </div>
    </>
  );
}

function TeacherHome() {
  const circles = useFetch<{ circles: Circle[] }>("/api/circles");
  const students = useFetch<{ total: number }>("/api/students?pageSize=1");
  // المعلّم قد يدرّس أكثر من حلقة (§15.5)
  const mine = circles.data?.circles ?? [];
  const circle = mine[0];
  // أكثر من حلقة فعّالة: بطاقة لكل حلقة باختصاراتها وحالة اليوم بدل سطر واحد يجمعها
  const live = mine.filter((c) => c.active);
  return (
    <>
      {live.length > 1 ? <CircleCards circles={live} total={students.data?.total} /> : (
        <div className="card" style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <span className="tile" style={{ padding: 0, border: 0, boxShadow: "none", background: "none" }}><span className="ico">{Icons.circle}</span></span>
          <div style={{ flex: 1 }}>
            <h2>{circle ? circle.name : "لم تُسنَد إليك حلقة بعد"}</h2>
            {circle && <p className="muted" style={{ margin: 0, fontSize: ".9rem" }}>{circle.primaryTeacherName ? `الأساسي: ${circle.primaryTeacherName}` : ""}{circle.assistantTeacherName ? ` · المساعد: ${circle.assistantTeacherName}` : ""}</p>}
          </div>
          <div className="stat" style={{ textAlign: "center" }}><b>{students.data?.total ?? "—"}</b><small>طلاب حلقتي</small></div>
        </div>
      )}

      <AttentionCard />

      <h2 className="section-title">اختصارات</h2>
      <div className="tiles">
        <Tile to="/app/daily" icon={Icons.check} title="التسميع اليومي" sub="سجّل حضور وتسميع اليوم" color="primary" />
        <Tile to="/app/students?new=1" icon={Icons.userPlus} title="إضافة طالب" sub="إلى إحدى حلقاتي" />
        <Tile to="/app/sard" icon={Icons.mic} title="السرد" sub="تسجيل سرد جديد" color="amber" />
        <Tile to="/app/tests" icon={Icons.award} title="الاختبارات" sub="تجريبي أو اقتراح رسمي" color="plum" />
        <Tile to="/app/reports" icon={Icons.clipboard} title="الكشف الشهري" sub="إنجاز حلقاتي" color="sky" />
        <Tile to="/app/follow-up" icon={Icons.users} title="متابعة طلابي" sub="الحضور والحفظ والاختبارات" color="teal" />
      </div>

      <ScheduleCard />
    </>
  );
}

/** بطاقات حلقات المعلّم متعدد الحلقات: كل حلقة باسمها وعدد طلابها وحالة تسجيل اليوم واختصاراتها. */
function CircleCards({ circles, total }: { circles: Circle[]; total: number | undefined }) {
  return (
    <>
      <h2 className="section-title">حلقاتي ({circles.length}){total !== undefined ? ` · ${total} طالباً` : ""}</h2>
      <div className="list">{circles.map((c) => <CircleCard key={c.id} circle={c} />)}</div>
    </>
  );
}

interface TodayBoard { rows: Array<{ record: unknown | null }>; scheduled?: boolean; cancellation?: unknown | null }

function CircleCard({ circle }: { circle: Circle }) {
  const board = useFetch<TodayBoard>(`/api/daily/board?date=${todayIso()}&circleId=${circle.id}`);
  const d = board.data;
  const done = d ? d.rows.filter((r) => r.record).length : 0;
  const status = !d ? "" : d.cancellation ? "حصة اليوم ملغاة" : d.scheduled === false ? "ليس يوم تسميع لهذه الحلقة" : `سُجّل اليوم ${done} من ${d.rows.length}`;
  const complete = !!d && !d.cancellation && d.scheduled !== false && d.rows.length > 0 && done === d.rows.length;
  return (
    <div className="card circle-card">
      <div className="head">
        <b>{circle.name}</b>
        <span className="chip">{circle.studentCount} طالباً</span>
      </div>
      {status && <small className="muted">{complete ? "✓ " : ""}{status}</small>}
      <div className="actions">
        <Link className="btn small" to={`/app/daily?circle=${circle.id}`}>التسميع</Link>
        <Link className="btn ghost small" to={`/app/students?circle=${circle.id}`}>الطلاب</Link>
        <Link className="btn ghost small" to={`/app/reports?circle=${circle.id}`}>الكشف</Link>
      </div>
    </div>
  );
}
