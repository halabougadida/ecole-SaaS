-- Schéma multi-tenant : base partagée, school_id sur chaque table métier.
-- Idempotent : peut être rejoué sans erreur.

CREATE TABLE IF NOT EXISTS plans (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text UNIQUE NOT NULL,
  price_monthly  integer NOT NULL DEFAULT 0,
  max_students   integer NOT NULL DEFAULT 100,
  max_users      integer NOT NULL DEFAULT 50
);

CREATE TABLE IF NOT EXISTS schools (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  slug          text UNIQUE NOT NULL,
  plan_id       uuid REFERENCES plans(id),
  status        text NOT NULL DEFAULT 'TRIAL',      -- TRIAL | ACTIVE | SUSPENDED
  trial_ends_at timestamptz,
  current_year  text NOT NULL DEFAULT '2026-2027',
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- school_id NULL = super admin de la plateforme
CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id     uuid REFERENCES schools(id),
  email         text NOT NULL,
  password_hash text NOT NULL,
  name          text NOT NULL,
  role          text NOT NULL, -- SUPER_ADMIN | ADMIN | TEACHER | PARENT | STUDENT | ACCOUNTANT
  deleted_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_school_email ON users (school_id, lower(email)) WHERE school_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS users_super_email ON users (lower(email)) WHERE school_id IS NULL;

CREATE TABLE IF NOT EXISTS classes (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id      uuid NOT NULL REFERENCES schools(id),
  level          text NOT NULL,
  section        text NOT NULL DEFAULT 'A',
  capacity       integer NOT NULL DEFAULT 30,
  annee_scolaire text NOT NULL,
  teacher_id     uuid REFERENCES users(id),
  deleted_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS subjects (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid NOT NULL REFERENCES schools(id),
  name        text NOT NULL,
  coefficient real NOT NULL DEFAULT 1,
  level       text,
  deleted_at  timestamptz
);

CREATE TABLE IF NOT EXISTS rooms (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id  uuid NOT NULL REFERENCES schools(id),
  name       text NOT NULL,
  capacity   integer NOT NULL DEFAULT 30,
  available  boolean NOT NULL DEFAULT true,
  deleted_at timestamptz
);

CREATE TABLE IF NOT EXISTS students (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id     uuid NOT NULL REFERENCES schools(id),
  first_name    text NOT NULL,
  last_name     text NOT NULL,
  birth_date    date,
  photo_url     text,
  medical_notes text,
  entry_year    text,
  class_id      uuid REFERENCES classes(id),
  parent_id     uuid REFERENCES users(id),
  user_id       uuid REFERENCES users(id),
  status        text NOT NULL DEFAULT 'ACTIVE',      -- PENDING (pré-inscription) | ACTIVE
  deleted_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS teacher_assignments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id      uuid NOT NULL REFERENCES schools(id),
  teacher_id     uuid NOT NULL REFERENCES users(id),
  subject_id     uuid NOT NULL REFERENCES subjects(id),
  class_id       uuid NOT NULL REFERENCES classes(id),
  annee_scolaire text NOT NULL,
  deleted_at     timestamptz
);

CREATE TABLE IF NOT EXISTS timetable_slots (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id      uuid NOT NULL REFERENCES schools(id),
  class_id       uuid NOT NULL REFERENCES classes(id),
  subject_id     uuid NOT NULL REFERENCES subjects(id),
  teacher_id     uuid NOT NULL REFERENCES users(id),
  room_id        uuid REFERENCES rooms(id),
  day            integer NOT NULL,                   -- 1 = lundi … 6 = samedi
  start_time     text NOT NULL,                      -- "08:00"
  end_time       text NOT NULL,
  annee_scolaire text NOT NULL,
  deleted_at     timestamptz
);

CREATE TABLE IF NOT EXISTS evaluations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id      uuid NOT NULL REFERENCES schools(id),
  class_id       uuid NOT NULL REFERENCES classes(id),
  subject_id     uuid NOT NULL REFERENCES subjects(id),
  title          text NOT NULL,
  type           text NOT NULL DEFAULT 'CONTROLE',   -- CONTROLE | EXAMEN
  term           integer NOT NULL DEFAULT 1,
  date           date NOT NULL DEFAULT current_date,
  max_score      real NOT NULL DEFAULT 20,
  annee_scolaire text NOT NULL,
  deleted_at     timestamptz
);

CREATE TABLE IF NOT EXISTS grades (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id      uuid NOT NULL REFERENCES schools(id),
  evaluation_id  uuid NOT NULL REFERENCES evaluations(id),
  student_id     uuid NOT NULL REFERENCES students(id),
  score          real NOT NULL,
  comment        text,
  annee_scolaire text NOT NULL,
  deleted_at     timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS grades_unique ON grades (evaluation_id, student_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS absences (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id      uuid NOT NULL REFERENCES schools(id),
  student_id     uuid NOT NULL REFERENCES students(id),
  date           date NOT NULL,
  justified      boolean NOT NULL DEFAULT false,
  reason         text,
  annee_scolaire text NOT NULL,
  deleted_at     timestamptz
);

CREATE TABLE IF NOT EXISTS fee_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id      uuid NOT NULL REFERENCES schools(id),
  label          text NOT NULL,
  amount         real NOT NULL,
  level          text,
  annee_scolaire text NOT NULL,
  deleted_at     timestamptz
);

CREATE TABLE IF NOT EXISTS payments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id      uuid NOT NULL REFERENCES schools(id),
  student_id     uuid NOT NULL REFERENCES students(id),
  amount         real NOT NULL,
  method         text NOT NULL,                      -- CASH | TRANSFER | MOBILE
  paid_at        timestamptz NOT NULL DEFAULT now(),
  note           text,
  receipt_no     text,
  annee_scolaire text NOT NULL,
  deleted_at     timestamptz
);

CREATE TABLE IF NOT EXISTS homework (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id      uuid NOT NULL REFERENCES schools(id),
  class_id       uuid NOT NULL REFERENCES classes(id),
  subject_id     uuid NOT NULL REFERENCES subjects(id),
  teacher_id     uuid NOT NULL REFERENCES users(id),
  title          text NOT NULL,
  description    text,
  due_date       timestamptz NOT NULL,
  max_score      real NOT NULL DEFAULT 20,
  attachments    jsonb NOT NULL DEFAULT '[]',
  correction_url text,
  annee_scolaire text NOT NULL,
  deleted_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS submissions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id    uuid NOT NULL REFERENCES schools(id),
  homework_id  uuid NOT NULL REFERENCES homework(id),
  student_id   uuid NOT NULL REFERENCES students(id),
  files        jsonb NOT NULL DEFAULT '[]',
  submitted_at timestamptz DEFAULT now(),   -- NULL = noté sans dépôt
  score        real,
  comment      text,
  graded_at    timestamptz,
  parent_seen  boolean NOT NULL DEFAULT false,
  UNIQUE (homework_id, student_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id  uuid NOT NULL REFERENCES schools(id),
  sender_id  uuid NOT NULL REFERENCES users(id),
  subject    text NOT NULL,
  body       text NOT NULL,
  status     text NOT NULL DEFAULT 'DRAFT',          -- DRAFT | SENT (immuable une fois SENT)
  attachments jsonb NOT NULL DEFAULT '[]',
  student_id uuid REFERENCES students(id),
  sent_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS message_recipients (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id  uuid NOT NULL REFERENCES schools(id),
  message_id uuid NOT NULL REFERENCES messages(id),
  user_id    uuid NOT NULL REFERENCES users(id),
  read_at    timestamptz,
  hidden_at  timestamptz,                            -- suppression côté destinataire uniquement
  UNIQUE (message_id, user_id)
);

CREATE TABLE IF NOT EXISTS announcements (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id  uuid NOT NULL REFERENCES schools(id),
  author_id  uuid NOT NULL REFERENCES users(id),
  title      text NOT NULL,
  body       text NOT NULL,
  audience   text NOT NULL DEFAULT 'ALL',            -- ALL | PARENT | TEACHER | STUDENT
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id  uuid NOT NULL REFERENCES schools(id),
  user_id    uuid NOT NULL REFERENCES users(id),
  title      text NOT NULL,
  body       text NOT NULL,
  link       text,
  read_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id  uuid,
  user_id    uuid,
  entity     text NOT NULL,
  entity_id  text,
  action     text NOT NULL,                          -- CREATE | UPDATE | DELETE | READ | SEND
  before     jsonb,
  after      jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Index de performance sur le filtre tenant
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT table_name FROM information_schema.columns
           WHERE column_name = 'school_id' AND table_schema = 'public'
  LOOP
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I (school_id)', t || '_school_idx', t);
  END LOOP;
END $$;

CREATE TABLE IF NOT EXISTS homework_seen (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid NOT NULL REFERENCES schools(id),
  homework_id uuid NOT NULL REFERENCES homework(id),
  student_id  uuid NOT NULL REFERENCES students(id),
  parent_id   uuid NOT NULL REFERENCES users(id),
  seen_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (homework_id, student_id, parent_id)
);
CREATE INDEX IF NOT EXISTS homework_seen_school_idx ON homework_seen (school_id);

-- Un numéro de reçu est unique PAR ÉCOLE (pas dans toute la base)
CREATE UNIQUE INDEX IF NOT EXISTS payments_receipt_unique ON payments (school_id, receipt_no) WHERE receipt_no IS NOT NULL;

-- Téléphone des utilisateurs (enseignants, parents…)
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone text;

-- ───── Paramètres de l'école (horaires de la journée, adresse, trimestres) ─────
ALTER TABLE schools ADD COLUMN IF NOT EXISTS address  text;
ALTER TABLE schools ADD COLUMN IF NOT EXISTS phone    text;
ALTER TABLE schools ADD COLUMN IF NOT EXISTS email    text;
ALTER TABLE schools ADD COLUMN IF NOT EXISTS day_start text NOT NULL DEFAULT '08:00';
ALTER TABLE schools ADD COLUMN IF NOT EXISTS day_end   text NOT NULL DEFAULT '17:00';
ALTER TABLE schools ADD COLUMN IF NOT EXISTS timezone  text NOT NULL DEFAULT 'Africa/Tunis';
ALTER TABLE schools ADD COLUMN IF NOT EXISTS terms     jsonb;   -- [{start,end} x3] ; null = non défini

-- ───── Calendrier scolaire ─────
CREATE TABLE IF NOT EXISTS school_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id  uuid NOT NULL REFERENCES schools(id),
  title      text NOT NULL,
  type       text NOT NULL DEFAULT 'EVENT',            -- HOLIDAY | EXAM | MEETING | EVENT
  start_date date NOT NULL,
  end_date   date NOT NULL,
  note       text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS school_events_school_idx ON school_events (school_id);

-- ───── Unicité métier (ignorée silencieusement si des doublons existent déjà) ─────
DO $$ BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS classes_unique ON classes (school_id, lower(level), lower(section), annee_scolaire) WHERE deleted_at IS NULL;
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'classes_unique ignoré'; END $$;
DO $$ BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS rooms_unique ON rooms (school_id, lower(name)) WHERE deleted_at IS NULL;
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'rooms_unique ignoré'; END $$;
DO $$ BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS subjects_unique ON subjects (school_id, lower(name), coalesce(level, '')) WHERE deleted_at IS NULL;
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'subjects_unique ignoré'; END $$;
DO $$ BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS absences_unique ON absences (student_id, date) WHERE deleted_at IS NULL;
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'absences_unique ignoré'; END $$;

-- ───── Fiche élève enrichie ─────
ALTER TABLE students ADD COLUMN IF NOT EXISTS gender          text;        -- F | M
ALTER TABLE students ADD COLUMN IF NOT EXISTS address         text;
ALTER TABLE students ADD COLUMN IF NOT EXISTS parent_relation text;       -- PERE | MERE | TUTEUR
ALTER TABLE students ADD COLUMN IF NOT EXISTS emergency_phone text;
ALTER TABLE users    ADD COLUMN IF NOT EXISTS address         text;
ALTER TABLE users    ADD COLUMN IF NOT EXISTS profession      text;
ALTER TABLE school_events ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

-- ───── Échéances automatiques : un paiement « À régler » est généré pour chaque tarif applicable ─────
ALTER TABLE payments ALTER COLUMN method DROP NOT NULL;
ALTER TABLE payments ALTER COLUMN paid_at DROP NOT NULL;
ALTER TABLE payments ALTER COLUMN paid_at DROP DEFAULT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS status      text NOT NULL DEFAULT 'CONFIRMED';  -- PENDING | CONFIRMED
ALTER TABLE payments ADD COLUMN IF NOT EXISTS fee_item_id uuid REFERENCES fee_items(id);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS label       text;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS created_at  timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS payments_student_idx ON payments (student_id);

-- ───── Business Intelligence : départs, origine géographique ─────
ALTER TABLE students ADD COLUMN IF NOT EXISTS city      text;
ALTER TABLE students ADD COLUMN IF NOT EXISTS left_at   date;
ALTER TABLE students ADD COLUMN IF NOT EXISTS left_reason text;
ALTER TABLE students ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at timestamptz;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS category text;   -- NULL | REQUEST | COMPLAINT (messages des parents)

-- Absences des enseignants et remplacements (module RH)
CREATE TABLE IF NOT EXISTS teacher_absences (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid NOT NULL REFERENCES schools(id),
  teacher_id  uuid NOT NULL REFERENCES users(id),
  date        date NOT NULL,
  reason      text,
  replaced_by uuid REFERENCES users(id),
  deleted_at  timestamptz
);
CREATE INDEX IF NOT EXISTS teacher_absences_school_idx ON teacher_absences (school_id);
