-- ─────────────────────────────────────────────────────────────
-- Andreal Board OS — database schema (PostgreSQL)
-- Idempotent: applied automatically on every start by db/client.ts (CREATE … IF NOT EXISTS).
-- Department rows live in one `records` table as JSONB, so fields can be added or renamed in
-- config/departments.ts without a migration. Put future structural changes in db/migrations/.
-- ─────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  email         TEXT UNIQUE NOT NULL,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'viewer',      -- admin | ceo | owner | viewer
  departments   JSONB NOT NULL DEFAULT '[]'::jsonb,  -- department keys an owner may edit
  company       TEXT NOT NULL DEFAULT 'All',         -- All | Andreal | Anderson
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS records (
  id          SERIAL PRIMARY KEY,
  dept        TEXT NOT NULL,                 -- operations | sales | marketing | hr | cashflow | rnd
  company     TEXT NOT NULL,                 -- Andreal | Anderson
  data        JSONB NOT NULL DEFAULT '{}'::jsonb,
  source      TEXT NOT NULL DEFAULT 'manual',-- manual | import | zoho | meta | google_ads | linkedin | seed
  external_id TEXT,
  created_by  INT,
  updated_by  INT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS records_dept_company_idx ON records (dept, company);
CREATE UNIQUE INDEX IF NOT EXISTS records_external_idx ON records (dept, source, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS targets (
  id      SERIAL PRIMARY KEY,
  company TEXT NOT NULL,          -- All | Andreal | Anderson
  metric  TEXT NOT NULL,          -- metric id from config/metrics.ts
  month   TEXT NOT NULL,          -- YYYY-MM
  value   DOUBLE PRECISION NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company, metric, month)
);

CREATE TABLE IF NOT EXISTS dept_notes (
  dept            TEXT PRIMARY KEY,
  status          TEXT,
  major_risk      TEXT,
  decision_needed TEXT,
  owner           TEXT,
  deadline        TEXT,
  notes           TEXT,
  updated_by      INT,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS snapshots (
  id        SERIAL PRIMARY KEY,
  snap_date DATE NOT NULL,
  company   TEXT NOT NULL,
  metrics   JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (snap_date, company)
);

CREATE TABLE IF NOT EXISTS alert_log (
  id         SERIAL PRIMARY KEY,
  run_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  rule       TEXT NOT NULL,
  severity   TEXT NOT NULL,
  dept       TEXT NOT NULL,
  company    TEXT,
  record_id  INT,
  message    TEXT NOT NULL,
  emailed_to TEXT
);
CREATE INDEX IF NOT EXISTS alert_log_run_idx ON alert_log (run_at);

CREATE TABLE IF NOT EXISTS sync_runs (
  id          SERIAL PRIMARY KEY,
  integration TEXT NOT NULL,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  status      TEXT NOT NULL DEFAULT 'running', -- running | ok | error | skipped
  rows        INT NOT NULL DEFAULT 0,
  message     TEXT
);

CREATE TABLE IF NOT EXISTS job_state (
  job          TEXT PRIMARY KEY,           -- sync | snapshot | alerts | weekly
  last_run_on  TEXT,                       -- YYYY-MM-DD (India time)
  last_status  TEXT,
  last_message TEXT,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id        SERIAL PRIMARY KEY,
  at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id   INT,
  action    TEXT NOT NULL,
  dept      TEXT,
  record_id INT,
  detail    JSONB
);

CREATE TABLE IF NOT EXISTS app_settings (
  key   TEXT PRIMARY KEY,                    -- e.g. auth_secret (generated when AUTH_SECRET is not set)
  value TEXT NOT NULL
);

-- Zoho Projects open tasks behind the Operations task KPIs (replaced on every sync; drill-down lists)
CREATE TABLE IF NOT EXISTS zoho_tasks (
  portal_id    TEXT NOT NULL,
  task_id      TEXT NOT NULL,
  project_id   TEXT,
  project_name TEXT,
  company      TEXT,
  task_key     TEXT,
  name         TEXT,
  tasklist     TEXT,
  status       TEXT,
  owners       TEXT,
  due_date     TEXT,
  link         TEXT,
  this_month   BOOLEAN NOT NULL DEFAULT false,
  due_today    BOOLEAN NOT NULL DEFAULT false,
  overdue      BOOLEAN NOT NULL DEFAULT false,
  overdue30    BOOLEAN NOT NULL DEFAULT false,
  posting      BOOLEAN NOT NULL DEFAULT false,
  synced_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (portal_id, task_id)
);

-- Zoho CRM calls and meetings (one row each), for the Sales effort snapshot
CREATE TABLE IF NOT EXISTS crm_activity (
  id        TEXT PRIMARY KEY,               -- call:<zoho id> | meeting:<zoho id>
  kind      TEXT NOT NULL,                  -- call | meeting
  day       TEXT NOT NULL,                  -- YYYY-MM-DD (India time)
  person    TEXT NOT NULL,                  -- caller / meeting generated by (falls back to the record owner)
  nature    TEXT,                           -- Unique | Follow-Up | Schedule Meeting | Failed | …
  detail    TEXT,                           -- call result / meeting mode
  modified  TEXT,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_activity_day ON crm_activity (day);
ALTER TABLE crm_activity ADD COLUMN IF NOT EXISTS status TEXT; -- call status: Completed / Scheduled / Overdue / Cancelled

-- Zoho CRM "Estimate to Job" (Andreal closings), read in full each sync
CREATE TABLE IF NOT EXISTS crm_jobs (
  id              TEXT PRIMARY KEY,
  job_no          TEXT,
  closing_date    TEXT,          -- YYYY-MM-DD (Closing Date)
  amount          NUMERIC NOT NULL DEFAULT 0,  -- Closing Amount
  client_type     TEXT,          -- Existing / Outbound / Inbound / Referral
  department      TEXT,
  prospector      TEXT,
  account         TEXT,
  pipeline_status TEXT,
  owner           TEXT,
  created         TEXT
);

-- Zoho Projects: each person's estimated hours on each task (for Occupancy / Efficiency / Utilization)
CREATE TABLE IF NOT EXISTS ops_task_work (
  task_id    TEXT NOT NULL,
  person_id  TEXT NOT NULL,                 -- Zoho Projects zpuid
  person     TEXT NOT NULL,
  task       TEXT,
  project    TEXT,
  est_hours  DOUBLE PRECISION NOT NULL DEFAULT 0,
  start_day  TEXT,                          -- YYYY-MM-DD (India time)
  end_day    TEXT,
  done_day   TEXT,                          -- completed on
  closed     BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (task_id, person_id)
);
ALTER TABLE ops_task_work ADD COLUMN IF NOT EXISTS est_kind TEXT; -- real | default (Zoho's 9 h/day fill-in) | placeholder (≤ 6 min) | none

-- Zoho Projects tasks (every task, incl. unassigned) for postings and task search
CREATE TABLE IF NOT EXISTS ops_tasks (
  task_id   TEXT PRIMARY KEY,
  project   TEXT,
  tasklist  TEXT,
  name      TEXT,
  parent_id TEXT,
  depth     INTEGER,
  status    TEXT,
  closed    BOOLEAN NOT NULL DEFAULT false,
  start_day TEXT,
  due_day   TEXT,
  done_day  TEXT,
  owners    TEXT,
  modified  TEXT
);
CREATE INDEX IF NOT EXISTS ops_tasks_project ON ops_tasks (project);

-- Zoho Projects time logs, hours per person per task per day
CREATE TABLE IF NOT EXISTS ops_timelog (
  person_id TEXT NOT NULL,
  person    TEXT NOT NULL,
  task_id   TEXT NOT NULL DEFAULT '',
  day       TEXT NOT NULL,
  hours     DOUBLE PRECISION NOT NULL DEFAULT 0,
  PRIMARY KEY (person_id, task_id, day)
);
CREATE INDEX IF NOT EXISTS ops_timelog_day ON ops_timelog (day);
