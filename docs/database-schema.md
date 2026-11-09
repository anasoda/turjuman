# مرجع بنية قاعدة بيانات Turjuman v2 (D1)

لقطة قراءة فقط من قاعدة الإنتاج بتاريخ 2026-09-29. كل تعريف CREATE TABLE أدناه يعرض جميع الأعمدة وأنواعها والقيم الافتراضية وقيود CHECK وUNIQUE والمفاتيح الأجنبية. الفهارس المعرفة صراحة مذكورة مع كل جدول. حدّث المرجع بعد كل هجرة.

## ملاحظات مهمة

- مركز الموقع: obai-01. قيّد استعلامات بيانات العمل بالمركز الصحيح.
- في circle_schedule: الأحد=0، الاثنين=1، الثلاثاء=2، الأربعاء=3، الخميس=4، الجمعة=5، السبت=6. قيمة slot للمغرب هي maghrib؛ عند ضبط الصلاة لا تستخدم ساعات start_time/end_time.
- مفاتيح المراحل الحالية: primary = ابتدائي؛ prep_secondary = إعدادي/ثانوي؛ talqeen = تلقين. مصدرها center_settings عند المفتاح levels.
- تعيينات المعلمين في circle_teachers: نوع primary أساسي وassistant مساعد؛ بيانات الحساب في users والملف في staff_profiles. صف stage_managers يمنح صلاحية مدير مرحلة.
- students.guardian_id يشير إلى guardians.id. حساب ولي الأمر، إن وجد، في users بدور مخزن student.
- معظم أعمدة *_at وقت Unix بالمللي ثانية. أعمدة date نصية.
- المخطط الفعلي قد يضم أعمدة توافق قديمة، مثل daily_records.next_kind وnext_from_*. راجع الهجرات والكود قبل استخدامها.

## فهرس الجداول (31)

_cf_KV، absence_notices، ajkam_course_students، ajkam_courses، announcements، audit_log، auth_rate_limits، center_settings، centers، circle_schedule، circle_teachers، circles، d1_migrations، daily_records، exam_sessions، guardians، monthly_reports، notifications، prayer_times، push_subscriptions، sard_records، staff_attendance، staff_profiles، stage_managers، student_monthly_plans، student_notes، student_transfers، students، test_questions، tests، users

## _cf_KV

```sql
CREATE TABLE _cf_KV (
        key TEXT PRIMARY KEY,
        value BLOB
      ) WITHOUT ROWID;
```

## absence_notices

```sql
CREATE TABLE absence_notices (
  id          TEXT PRIMARY KEY,
  center_id   TEXT NOT NULL REFERENCES centers(id),
  student_id  TEXT NOT NULL REFERENCES students(id),
  date        TEXT NOT NULL,
  reason      TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  UNIQUE (student_id, date)
);
```

```sql
CREATE INDEX idx_absence_center_date ON absence_notices(center_id, date);
```

## ajkam_course_students

```sql
CREATE TABLE ajkam_course_students (
  course_id   TEXT NOT NULL REFERENCES ajkam_courses(id),
  student_id  TEXT NOT NULL REFERENCES students(id),
  PRIMARY KEY (course_id, student_id)
);
```

## ajkam_courses

```sql
CREATE TABLE ajkam_courses (
  id          TEXT PRIMARY KEY,
  center_id   TEXT NOT NULL REFERENCES centers(id),
  name        TEXT NOT NULL,
  starts_on   TEXT,
  ends_on     TEXT,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  created_at  INTEGER NOT NULL
);
```

## announcements

```sql
CREATE TABLE announcements (
  id          TEXT PRIMARY KEY,
  center_id   TEXT NOT NULL REFERENCES centers(id),
  author_id   TEXT NOT NULL REFERENCES users(id),
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  audience    TEXT NOT NULL CHECK (audience IN ('all', 'students', 'staff')),
  created_at  INTEGER NOT NULL
, scope_kind TEXT NOT NULL DEFAULT 'center', scope_id TEXT);
```

```sql
CREATE INDEX idx_ann_center ON announcements(center_id, created_at DESC);
```

## audit_log

```sql
CREATE TABLE audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  center_id   TEXT NOT NULL,
  user_id     TEXT,
  action      TEXT NOT NULL,
  entity      TEXT NOT NULL,
  entity_id   TEXT NOT NULL DEFAULT '',
  details     TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
```

```sql
CREATE INDEX idx_audit_center_time ON audit_log(center_id, created_at DESC);
```

## auth_rate_limits

```sql
CREATE TABLE auth_rate_limits (
  key_hash       TEXT PRIMARY KEY,
  attempts       INTEGER NOT NULL,
  window_start   INTEGER NOT NULL,
  blocked_until  INTEGER NOT NULL DEFAULT 0
);
```

## center_settings

```sql
CREATE TABLE center_settings (
  center_id   TEXT NOT NULL REFERENCES centers(id),
  key         TEXT NOT NULL,
  value_json  TEXT NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (center_id, key)
);
```

## centers

```sql
CREATE TABLE centers (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  subtitle    TEXT NOT NULL DEFAULT 'لتحفيظ القرآن الكريم',
  logo        TEXT NOT NULL DEFAULT '',
  phone       TEXT NOT NULL DEFAULT '',
  whatsapp    TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at  INTEGER NOT NULL
);
```

## circle_schedule

```sql
CREATE TABLE circle_schedule (
  id          TEXT PRIMARY KEY,
  center_id   TEXT NOT NULL REFERENCES centers(id),
  circle_id   TEXT NOT NULL REFERENCES circles(id),
  weekday     INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time  TEXT NOT NULL,
  end_time    TEXT NOT NULL,
  place       TEXT NOT NULL DEFAULT ''
, slot TEXT NOT NULL DEFAULT '');
```

```sql
CREATE INDEX idx_schedule_circle ON circle_schedule(circle_id);
```

## circle_teachers

```sql
CREATE TABLE "circle_teachers" (
  circle_id   TEXT NOT NULL REFERENCES circles(id),
  teacher_id  TEXT NOT NULL REFERENCES users(id),
  kind        TEXT NOT NULL CHECK (kind IN ('primary', 'assistant')),
  PRIMARY KEY (circle_id, teacher_id)
);
```

```sql
CREATE UNIQUE INDEX idx_circle_one_kind ON circle_teachers(circle_id, kind);
```

```sql
CREATE INDEX idx_circle_teachers_teacher ON circle_teachers(teacher_id);
```

## circles

```sql
CREATE TABLE circles (
  id          TEXT PRIMARY KEY,
  center_id   TEXT NOT NULL REFERENCES centers(id),
  name        TEXT NOT NULL,
  category    TEXT NOT NULL CHECK (category IN ('male', 'female')),
  level_key   TEXT NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  UNIQUE (center_id, name)
);
```

## d1_migrations

```sql
CREATE TABLE "d1_migrations"(
		id         INTEGER PRIMARY KEY AUTOINCREMENT,
		name       TEXT UNIQUE,
		applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);
```

## daily_records

```sql
CREATE TABLE "daily_records" (
  id           TEXT PRIMARY KEY,
  center_id    TEXT NOT NULL REFERENCES centers(id),
  student_id   TEXT NOT NULL REFERENCES students(id),
  recorded_by  TEXT REFERENCES users(id),
  date         TEXT NOT NULL,
  attendance   TEXT NOT NULL CHECK (attendance IN ('present', 'absent', 'excused', 'late')),
  direction    TEXT NOT NULL CHECK (direction IN ('descending', 'ascending')),
  from_surah   INTEGER, from_ayah INTEGER,
  to_surah     INTEGER, to_ayah   INTEGER,
  verses       INTEGER NOT NULL DEFAULT 0,
  pages        INTEGER NOT NULL DEFAULT 0,
  grade        TEXT NOT NULL DEFAULT '',
  note         TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL, review_from_surah INTEGER, review_from_ayah INTEGER, review_to_surah INTEGER, review_to_ayah INTEGER, review_verses INTEGER NOT NULL DEFAULT 0, review_pages INTEGER NOT NULL DEFAULT 0, review_grade TEXT NOT NULL DEFAULT '', circle_id TEXT REFERENCES circles(id) ON DELETE SET NULL, next_kind TEXT CHECK (next_kind IN ('memorize', 'review')), next_from_surah INTEGER, next_from_ayah INTEGER, next_to_surah INTEGER, next_to_ayah INTEGER, next_note TEXT NOT NULL DEFAULT '', next_memorize_from_surah INTEGER, next_memorize_from_ayah INTEGER, next_memorize_to_surah INTEGER, next_memorize_to_ayah INTEGER, next_review_from_surah INTEGER, next_review_from_ayah INTEGER, next_review_to_surah INTEGER, next_review_to_ayah INTEGER,
  UNIQUE (student_id, date)
);
```

```sql
CREATE INDEX idx_daily_center_date ON daily_records(center_id, date);
```

## exam_sessions

```sql
CREATE TABLE exam_sessions (
  id TEXT PRIMARY KEY,
  center_id TEXT NOT NULL REFERENCES centers(id),
  test_id TEXT NOT NULL UNIQUE REFERENCES tests(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id),
  examiner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'completed')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER
, allow_non_quranic INTEGER NOT NULL DEFAULT 1);
```

```sql
CREATE INDEX idx_exam_sessions_student ON exam_sessions(student_id, created_at DESC);
```

## guardians

```sql
CREATE TABLE "guardians" (
  id          TEXT PRIMARY KEY,
  center_id   TEXT NOT NULL REFERENCES centers(id),
  
  user_id     TEXT REFERENCES users(id),
  name        TEXT NOT NULL DEFAULT '',
  national_id TEXT,
  
  call_phone  TEXT NOT NULL DEFAULT '',
  wa_cc       TEXT NOT NULL DEFAULT '970',
  wa_national TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
```

```sql
CREATE INDEX idx_guardians_center      ON guardians(center_id, wa_national);
```

```sql
CREATE UNIQUE INDEX idx_guardians_national_id_unique
  ON guardians(center_id, national_id) WHERE national_id IS NOT NULL AND national_id != '';
```

```sql
CREATE INDEX idx_guardians_user        ON guardians(user_id);
```

## monthly_reports

```sql
CREATE TABLE monthly_reports (
  id            TEXT PRIMARY KEY,
  center_id     TEXT NOT NULL REFERENCES centers(id),
  student_id    TEXT NOT NULL REFERENCES students(id),
  month         TEXT NOT NULL,
  direction     TEXT NOT NULL CHECK (direction IN ('descending', 'ascending')),
  start_surah   INTEGER NOT NULL, start_ayah INTEGER NOT NULL,
  end_surah     INTEGER NOT NULL, end_ayah   INTEGER NOT NULL,
  pages         INTEGER NOT NULL DEFAULT 0,
  plan_pages    INTEGER NOT NULL DEFAULT 0,
  saved_by      TEXT REFERENCES users(id),
  saved_at      INTEGER NOT NULL, review_pages INTEGER NOT NULL DEFAULT 0, review_plan_pages INTEGER NOT NULL DEFAULT 0,
  UNIQUE (student_id, month)
);
```

```sql
CREATE INDEX idx_reports_center_month ON monthly_reports(center_id, month);
```

## notifications

```sql
CREATE TABLE notifications (
  id          TEXT PRIMARY KEY,
  center_id   TEXT NOT NULL REFERENCES centers(id),
  user_id     TEXT NOT NULL REFERENCES users(id),
  kind        TEXT NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL DEFAULT '',
  link        TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  read_at     INTEGER
, source_id TEXT);
```

```sql
CREATE INDEX idx_notif_announcement_source ON notifications(center_id, kind, source_id);
```

```sql
CREATE INDEX idx_notif_user ON notifications(user_id, read_at, created_at DESC);
```

## prayer_times

```sql
CREATE TABLE prayer_times (
  center_id   TEXT NOT NULL REFERENCES centers(id),
  date        TEXT NOT NULL,
  fajr        TEXT NOT NULL,
  sunrise     TEXT NOT NULL,
  dhuhr       TEXT NOT NULL,
  asr         TEXT NOT NULL,
  maghrib     TEXT NOT NULL,
  isha        TEXT NOT NULL,
  PRIMARY KEY (center_id, date)
);
```

## push_subscriptions

```sql
CREATE TABLE push_subscriptions (
  id TEXT PRIMARY KEY,
  center_id TEXT NOT NULL REFERENCES centers(id),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth_secret TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
```

```sql
CREATE INDEX idx_push_user ON push_subscriptions(center_id, user_id);
```

## sard_records

```sql
CREATE TABLE sard_records (
  id           TEXT PRIMARY KEY,
  center_id    TEXT NOT NULL REFERENCES centers(id),
  student_id   TEXT NOT NULL REFERENCES students(id),
  recorded_by  TEXT REFERENCES users(id),
  date         TEXT NOT NULL,
  stage        TEXT NOT NULL CHECK (stage IN ('trial', 'final')),
  direction    TEXT NOT NULL CHECK (direction IN ('descending', 'ascending')),
  from_surah   INTEGER NOT NULL, from_ayah INTEGER NOT NULL,
  to_surah     INTEGER NOT NULL, to_ayah   INTEGER NOT NULL,
  verses       INTEGER NOT NULL DEFAULT 0,
  mistakes     INTEGER NOT NULL DEFAULT 0,
  alerts       INTEGER NOT NULL DEFAULT 0,
  score        REAL NOT NULL,
  band         TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL
, circle_id TEXT REFERENCES circles(id) ON DELETE SET NULL);
```

```sql
CREATE INDEX idx_sard_student ON sard_records(student_id, date);
```

## staff_attendance

```sql
CREATE TABLE staff_attendance (
  id          TEXT PRIMARY KEY,
  center_id   TEXT NOT NULL REFERENCES centers(id),
  user_id     TEXT NOT NULL REFERENCES users(id),
  date        TEXT NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('present', 'absent', 'late', 'excused')),
  note        TEXT NOT NULL DEFAULT '',
  recorded_by TEXT REFERENCES users(id),
  updated_at  INTEGER NOT NULL,
  UNIQUE (user_id, date)
);
```

```sql
CREATE INDEX idx_staff_att_center_date ON staff_attendance(center_id, date);
```

## staff_profiles

```sql
CREATE TABLE staff_profiles (
  user_id           TEXT PRIMARY KEY REFERENCES users(id),
  national_id       TEXT,
  phone             TEXT NOT NULL DEFAULT '',
  birth             TEXT,
  gender            TEXT CHECK (gender IN ('male', 'female')),
  email             TEXT NOT NULL DEFAULT '',
  address           TEXT NOT NULL DEFAULT '',
  qualification     TEXT NOT NULL DEFAULT '',
  ajkam_course      TEXT NOT NULL DEFAULT '',
  memorized_parts   INTEGER NOT NULL DEFAULT 0,
  photo             TEXT NOT NULL DEFAULT ''
, wa_cc TEXT NOT NULL DEFAULT '970', wa_national TEXT NOT NULL DEFAULT '');
```

## stage_managers

```sql
CREATE TABLE stage_managers (
  user_id   TEXT NOT NULL REFERENCES users(id),
  center_id TEXT NOT NULL REFERENCES centers(id),
  level_key TEXT NOT NULL,
  PRIMARY KEY (user_id, level_key)
);
```

```sql
CREATE INDEX idx_stage_managers_center ON stage_managers(center_id, level_key);
```

## student_monthly_plans

```sql
CREATE TABLE student_monthly_plans (
  center_id TEXT NOT NULL REFERENCES centers(id),
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  memorize_pages INTEGER NOT NULL CHECK (memorize_pages BETWEEN 0 AND 604),
  review_pages INTEGER NOT NULL CHECK (review_pages BETWEEN 0 AND 604),
  set_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (student_id, month)
);
```

```sql
CREATE INDEX idx_student_monthly_plans_center_month ON student_monthly_plans(center_id, month);
```

## student_notes

```sql
CREATE TABLE student_notes (
  id          TEXT PRIMARY KEY,
  center_id   TEXT NOT NULL REFERENCES centers(id),
  student_id  TEXT NOT NULL REFERENCES students(id),
  author_id   TEXT NOT NULL REFERENCES users(id),
  body        TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
```

```sql
CREATE INDEX idx_notes_student ON student_notes(student_id, created_at DESC);
```

## student_transfers

```sql
CREATE TABLE student_transfers (
  id TEXT PRIMARY KEY,
  center_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  from_circle_id TEXT NOT NULL,
  to_circle_id TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  applied INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
```

```sql
CREATE INDEX idx_transfers_due ON student_transfers(center_id, applied, effective_from);
```

```sql
CREATE INDEX idx_transfers_student ON student_transfers(student_id, effective_from);
```

## students

```sql
CREATE TABLE students (
  id                  TEXT PRIMARY KEY,
  center_id           TEXT NOT NULL REFERENCES centers(id),
  user_id             TEXT REFERENCES users(id),
  national_id         TEXT NOT NULL,
  name                TEXT NOT NULL,
  birth               TEXT NOT NULL,
  gender              TEXT NOT NULL CHECK (gender IN ('male', 'female')),
  circle_id           TEXT REFERENCES circles(id),
  
  direction           TEXT NOT NULL DEFAULT 'descending' CHECK (direction IN ('descending', 'ascending')),
  memorized_parts     INTEGER NOT NULL DEFAULT 0 CHECK (memorized_parts BETWEEN 0 AND 30),
  last_surah          INTEGER NOT NULL DEFAULT 114 CHECK (last_surah BETWEEN 1 AND 114),
  last_ayah           INTEGER NOT NULL DEFAULT 0 CHECK (last_ayah >= 0),
  ajkam_course        TEXT NOT NULL DEFAULT '',
  monthly_plan_pages  INTEGER NOT NULL DEFAULT 0 CHECK (monthly_plan_pages >= 0),
  photo               TEXT NOT NULL DEFAULT '',
  joined_at           TEXT,
  archived_at         INTEGER,
  archive_reason      TEXT NOT NULL DEFAULT '',
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL, honor_consent INTEGER NOT NULL DEFAULT 0, phone_cc       TEXT NOT NULL DEFAULT '970', phone_national TEXT NOT NULL DEFAULT '', guardian_id TEXT, monthly_review_plan_pages INTEGER NOT NULL DEFAULT 0, guardian_relation TEXT NOT NULL DEFAULT 'father' CHECK (guardian_relation IN ('father', 'mother', 'other')), guardian_relation_detail TEXT NOT NULL DEFAULT '', review_start_surah INTEGER CHECK (review_start_surah BETWEEN 1 AND 114), review_start_ayah INTEGER CHECK (review_start_ayah BETWEEN 1 AND 286),
  UNIQUE (center_id, national_id)
);
```

```sql
CREATE INDEX idx_students_archived ON students(center_id, archived_at);
```

```sql
CREATE INDEX idx_students_circle ON students(center_id, circle_id);
```

```sql
CREATE INDEX idx_students_guardian_id ON students(center_id, guardian_id);
```

```sql
CREATE INDEX idx_students_phone   ON students(center_id, phone_national);
```

## test_questions

```sql
CREATE TABLE test_questions (
  id         TEXT PRIMARY KEY,
  test_id    TEXT NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL,
  label      TEXT NOT NULL DEFAULT '',
  is_quranic INTEGER NOT NULL DEFAULT 1,
  surah      INTEGER,
  ayah       INTEGER,
  max_score  REAL NOT NULL DEFAULT 25,
  warnings   INTEGER NOT NULL DEFAULT 0,
  errors     INTEGER NOT NULL DEFAULT 0,
  score      REAL,
  created_at INTEGER NOT NULL
, session_id TEXT REFERENCES exam_sessions(id) ON DELETE CASCADE, position_kind TEXT CHECK (position_kind IN ('surah_start', 'ayah', 'none')), text TEXT NOT NULL DEFAULT '', student_answer TEXT NOT NULL DEFAULT '');
```

```sql
CREATE UNIQUE INDEX idx_test_questions_session_seq ON test_questions(session_id, seq);
```

```sql
CREATE INDEX idx_test_questions_test ON test_questions(test_id, seq);
```

## tests

```sql
CREATE TABLE tests (
  id            TEXT PRIMARY KEY,
  center_id     TEXT NOT NULL REFERENCES centers(id),
  student_id    TEXT NOT NULL REFERENCES students(id),
  kind          TEXT NOT NULL CHECK (kind IN ('trial', 'official')),
  status        TEXT NOT NULL CHECK (status IN ('proposed', 'approved', 'rejected', 'completed')),
  test_type     TEXT NOT NULL CHECK (test_type IN ('single', 'chain')),
  parts         INTEGER NOT NULL CHECK (parts BETWEEN 1 AND 30),
  range_text    TEXT NOT NULL DEFAULT '',
  test_date     TEXT,
  score         REAL,
  passed        INTEGER,
  proposed_by   TEXT REFERENCES users(id),
  decided_by    TEXT REFERENCES users(id),
  decided_at    INTEGER,
  notes         TEXT NOT NULL DEFAULT '',
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
, range_from_surah INTEGER, range_from_ayah INTEGER, range_to_surah INTEGER, range_to_ayah INTEGER, range_kind TEXT CHECK (range_kind IN ('juz', 'surah')), range_from_juz INTEGER, range_to_juz INTEGER, circle_id TEXT REFERENCES circles(id) ON DELETE SET NULL);
```

```sql
CREATE INDEX idx_tests_center_status ON tests(center_id, status, created_at DESC);
```

```sql
CREATE INDEX idx_tests_student ON tests(student_id);
```

## users

```sql
CREATE TABLE users (
  id                  TEXT PRIMARY KEY,
  center_id           TEXT NOT NULL REFERENCES centers(id),
  role                TEXT NOT NULL CHECK (role IN ('admin', 'secretary', 'teacher', 'exam_committee', 'student')),
  username            TEXT NOT NULL COLLATE NOCASE,
  display_name        TEXT NOT NULL,
  password_hash       TEXT NOT NULL,
  password_salt       TEXT NOT NULL,
  password_iterations INTEGER NOT NULL DEFAULT 100000,
  active              INTEGER NOT NULL DEFAULT 1,
  session_version     INTEGER NOT NULL DEFAULT 1,
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL,
  UNIQUE (center_id, username)
);
```

```sql
CREATE INDEX idx_users_center_role ON users(center_id, role);
```

