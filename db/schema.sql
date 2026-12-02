-- DHAARI V3 Relational Database Schema (SQLite)
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS migrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS organisations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('school','ngo','employer','authority','bank','training')),
  registration_number TEXT,
  state TEXT,
  district TEXT,
  verification_status TEXT NOT NULL DEFAULT 'Pending' CHECK (verification_status IN ('Pending','Under Review','Verified','Rejected','Suspended','Expired')),
  can_attest INTEGER NOT NULL DEFAULT 0,
  subscription_tier TEXT NOT NULL DEFAULT 'free',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('student','faculty','school','ngo','employer','admin')),
  org_id TEXT REFERENCES organisations(id),
  org_admin INTEGER NOT NULL DEFAULT 0 CHECK (org_admin IN (0,1)),
  admin_level TEXT NOT NULL DEFAULT 'none' CHECK (admin_level IN ('none','admin','superadmin')),
  student_id TEXT,
  name TEXT NOT NULL,
  mobile TEXT UNIQUE,
  email TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  verified INTEGER NOT NULL DEFAULT 0,
  verification_status TEXT NOT NULL DEFAULT 'Verified' CHECK (verification_status IN ('Pending','Under Review','Verified','Rejected','Suspended','Expired')),
  language TEXT NOT NULL DEFAULT 'English',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS verification_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  org_id TEXT REFERENCES organisations(id),
  role TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Under Review','Verified','Rejected','Suspended','Expired','Additional Information Required')),
  identity_doc_ref TEXT,
  qualification_doc_ref TEXT,
  org_doc_ref TEXT,
  institution_name TEXT,
  subject_expertise TEXT,
  experience_years INTEGER,
  verification_method TEXT NOT NULL DEFAULT 'manual_admin_review',
  external_ref_id TEXT,
  degree_verified INTEGER NOT NULL DEFAULT 0,
  affiliation_verified INTEGER NOT NULL DEFAULT 0,
  reviewer_id TEXT REFERENCES users(id),
  review_reason TEXT,
  reviewed_at TEXT,
  expires_at TEXT,
  identity_doc_type TEXT,
  government_id_enc TEXT,
  government_id_last4 TEXT,
  representative_name TEXT,
  income_doc_ref TEXT,
  additional_info_note TEXT,
  privacy_consent INTEGER NOT NULL DEFAULT 0,
  consent_recorded_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id),
  name TEXT NOT NULL,
  age INTEGER,
  dob TEXT,
  gender TEXT DEFAULT 'Prefer not to say',
  state TEXT DEFAULT '',
  district TEXT DEFAULT '',
  village TEXT DEFAULT '',
  school_id TEXT REFERENCES organisations(id),
  school_name TEXT DEFAULT '',
  education_level TEXT DEFAULT '',
  class_level INTEGER,
  annual_income INTEGER,
  income_range TEXT DEFAULT '',
  category TEXT DEFAULT 'Prefer not to say',
  marks INTEGER,
  language TEXT DEFAULT 'English',
  skills_json TEXT NOT NULL DEFAULT '[]',
  confirmed_skills_json TEXT NOT NULL DEFAULT '[]',
  interests_json TEXT NOT NULL DEFAULT '[]',
  saved_careers_json TEXT NOT NULL DEFAULT '[]',
  learning_progress_json TEXT NOT NULL DEFAULT '{}',
  onboarding_complete INTEGER NOT NULL DEFAULT 0,
  onboarding_step INTEGER NOT NULL DEFAULT 1,
  consent_data INTEGER NOT NULL DEFAULT 0,
  consent_guardian INTEGER NOT NULL DEFAULT 0,
  consent_recorded_at TEXT,
  color TEXT DEFAULT 'peach',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mentorships (
  id TEXT PRIMARY KEY,
  faculty_user_id TEXT NOT NULL REFERENCES users(id),
  student_id TEXT NOT NULL REFERENCES students(id),
  condition_type TEXT NOT NULL CHECK (condition_type IN ('same_school','external_request')),
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Active','Rejected','Revoked')),
  school_verified INTEGER NOT NULL DEFAULT 0,
  guardian_consent INTEGER NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS videos (
  id TEXT PRIMARY KEY,
  faculty_user_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  subject TEXT NOT NULL,
  topic TEXT NOT NULL,
  language TEXT NOT NULL,
  education_level TEXT NOT NULL,
  file_path TEXT NOT NULL,
  thumbnail_path TEXT,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending Moderation' CHECK (status IN ('Pending Moderation','Published','Unpublished','Reported','Removed')),
  report_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS schemes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  department TEXT NOT NULL,
  type TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  start_date TEXT,
  deadline TEXT NOT NULL,
  location TEXT NOT NULL,
  description TEXT NOT NULL,
  rules_json TEXT NOT NULL DEFAULT '{}',
  required_documents_json TEXT NOT NULL DEFAULT '[]',
  official_url TEXT NOT NULL,
  source_name TEXT NOT NULL,
  source_connector TEXT NOT NULL,
  last_synced_at TEXT NOT NULL,
  last_verified_at TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id),
  scheme_id TEXT NOT NULL REFERENCES schemes(id),
  scheme_title TEXT NOT NULL,
  official_url TEXT,
  status TEXT NOT NULL DEFAULT 'Saved' CHECK (status IN ('Saved','Preparing Documents','Ready to Apply','Applied','Under Review','Approved','Rejected','Benefit Received')),
  documents_checked_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT DEFAULT '',
  user_reported INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(student_id, scheme_id)
);

CREATE TABLE IF NOT EXISTS claims (
  id TEXT PRIMARY KEY,
  scheme_id TEXT NOT NULL REFERENCES schemes(id),
  scheme_title TEXT NOT NULL,
  student_id TEXT NOT NULL REFERENCES students(id),
  student_name TEXT NOT NULL,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL,
  attestations_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS credentials (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id),
  holder TEXT NOT NULL,
  title TEXT NOT NULL,
  issuer_org TEXT NOT NULL REFERENCES organisations(id),
  fields_json TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  revoked_at TEXT,
  revoked_by TEXT,
  revoke_reason TEXT
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL,
  subject TEXT NOT NULL,
  detail TEXT NOT NULL,
  status TEXT NOT NULL,
  date TEXT NOT NULL,
  ref TEXT,
  payload_hash TEXT,
  org TEXT,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS api_clients (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organisations(id),
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes_json TEXT NOT NULL DEFAULT '[]',
  rate_limit_per_min INTEGER NOT NULL DEFAULT 60,
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Revoked')),
  subscription_tier TEXT NOT NULL DEFAULT 'partner_standard',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS api_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id TEXT REFERENCES api_clients(id),
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_queue (
  op_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  op_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  client_timestamp TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Synced',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id TEXT,
  actor_role TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  detail TEXT,
  created_at TEXT NOT NULL
);

-- Configurable B2B subscriptions and optional paid educator resources.
CREATE TABLE IF NOT EXISTS billing_plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  customer_category TEXT NOT NULL CHECK (customer_category IN ('employer','ngo','school','institution')),
  price_inr INTEGER NOT NULL CHECK (price_inr >= 0),
  billing_period TEXT NOT NULL DEFAULT 'month' CHECK (billing_period IN ('month','year')),
  limits_json TEXT NOT NULL DEFAULT '{}',
  features_json TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS organisation_subscriptions (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organisations(id),
  plan_id TEXT NOT NULL REFERENCES billing_plans(id),
  status TEXT NOT NULL CHECK (status IN ('Pending','Active','Past Due','Expired','Cancelled')),
  starts_at TEXT, expires_at TEXT, auto_renew INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY,
  org_id TEXT REFERENCES organisations(id),
  student_user_id TEXT REFERENCES users(id),
  educator_user_id TEXT REFERENCES users(id),
  subscription_id TEXT REFERENCES organisation_subscriptions(id),
  kind TEXT NOT NULL CHECK (kind IN ('subscription','marketplace')),
  status TEXT NOT NULL CHECK (status IN ('Created','Pending','Successful','Failed','Refund Pending','Refunded','Cancelled')),
  amount_inr INTEGER NOT NULL CHECK (amount_inr >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  commission_inr INTEGER NOT NULL DEFAULT 0 CHECK (commission_inr >= 0),
  educator_payout_inr INTEGER NOT NULL DEFAULT 0 CHECK (educator_payout_inr >= 0),
  gateway TEXT NOT NULL DEFAULT 'demo',
  gateway_order_id TEXT, gateway_payment_id TEXT, gateway_signature TEXT,
  description TEXT NOT NULL, metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL UNIQUE REFERENCES transactions(id),
  org_id TEXT NOT NULL REFERENCES organisations(id),
  invoice_number TEXT NOT NULL UNIQUE,
  amount_inr INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Pending','Paid','Void','Refunded')),
  issued_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS marketplace_orders (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL UNIQUE REFERENCES transactions(id),
  resource_title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Created','Paid','Cancelled','Refunded')),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS marketplace_payouts (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL UNIQUE REFERENCES transactions(id),
  educator_user_id TEXT NOT NULL REFERENCES users(id),
  amount_inr INTEGER NOT NULL CHECK (amount_inr >= 0),
  status TEXT NOT NULL CHECK (status IN ('Pending','Processing','Paid','Failed')),
  provider_reference TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payment_webhook_events (
  id TEXT PRIMARY KEY, gateway TEXT NOT NULL, gateway_event_id TEXT NOT NULL,
  payload_hash TEXT NOT NULL, received_at TEXT NOT NULL, processed_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('Received','Processed','Rejected')),
  UNIQUE(gateway,gateway_event_id)
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_org ON organisation_subscriptions(org_id,status);
CREATE INDEX IF NOT EXISTS idx_transactions_org ON transactions(org_id,created_at);
CREATE INDEX IF NOT EXISTS idx_transactions_status ON transactions(status,kind);
CREATE INDEX IF NOT EXISTS idx_invoices_org ON invoices(org_id,issued_at);
CREATE INDEX IF NOT EXISTS idx_marketplace_payouts_educator ON marketplace_payouts(educator_user_id,status);

CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_verif_status ON verification_requests(status);
CREATE INDEX IF NOT EXISTS idx_mentorships_faculty ON mentorships(faculty_user_id, status);
CREATE INDEX IF NOT EXISTS idx_mentorships_student ON mentorships(student_id, status);
CREATE INDEX IF NOT EXISTS idx_videos_status ON videos(status);
CREATE INDEX IF NOT EXISTS idx_apps_student ON applications(student_id);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_logs(actor_id, created_at);
