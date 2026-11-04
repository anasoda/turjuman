-- مراجعة عامة (تجهيز لاختبار أو سرد): يبقى نطاقها لحساب الصفحات، وتقرير المجموعة يكتب «مراجعة» وحدها
ALTER TABLE daily_records ADD COLUMN review_general INTEGER NOT NULL DEFAULT 0;
