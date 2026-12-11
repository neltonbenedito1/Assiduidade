CREATE TABLE users(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN('admin','operator','supervisor')), active INTEGER DEFAULT 1);
CREATE TABLE password_resets(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires_at TEXT NOT NULL);
CREATE TABLE departments(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL);
CREATE TABLE work_schedules(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL,
  lunch_minutes INTEGER DEFAULT 60, tolerance_minutes INTEGER DEFAULT 10, work_days TEXT DEFAULT '1,2,3,4,5');
CREATE TABLE employees(id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, department_id INTEGER REFERENCES departments(id),
  position TEXT, phone TEXT, email TEXT, hired_at TEXT, status TEXT DEFAULT 'active' CHECK(status IN('active','inactive','suspended')),
  schedule_id INTEGER REFERENCES work_schedules(id));
CREATE TABLE attendance_records(id INTEGER PRIMARY KEY AUTOINCREMENT, employee_id INTEGER NOT NULL REFERENCES employees(id), work_date TEXT NOT NULL,
  check_in TEXT NOT NULL, check_out TEXT, late_minutes INTEGER DEFAULT 0, worked_minutes INTEGER, overtime_minutes INTEGER DEFAULT 0,
  early_leave_minutes INTEGER DEFAULT 0, in_by INTEGER REFERENCES users(id), out_by INTEGER REFERENCES users(id), ip TEXT, notes TEXT, UNIQUE(employee_id, work_date));
CREATE INDEX idx_att_date ON attendance_records(work_date);
CREATE TABLE attendance_corrections(id INTEGER PRIMARY KEY AUTOINCREMENT, record_id INTEGER NOT NULL REFERENCES attendance_records(id),
  field TEXT NOT NULL CHECK(field IN('check_in','check_out')), original_value TEXT, new_value TEXT NOT NULL, reason TEXT NOT NULL,
  status TEXT DEFAULT 'pending' CHECK(status IN('pending','approved','rejected')), requested_by INTEGER REFERENCES users(id), decided_by INTEGER REFERENCES users(id),
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), decided_at TEXT);
CREATE TABLE absences(id INTEGER PRIMARY KEY AUTOINCREMENT, employee_id INTEGER NOT NULL REFERENCES employees(id), date_from TEXT NOT NULL, date_to TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN('falta','ferias','licenca')), reason TEXT, attachment_url TEXT,
  status TEXT DEFAULT 'pending' CHECK(status IN('pending','approved','rejected')), justified INTEGER DEFAULT 0,
  created_by INTEGER REFERENCES users(id), decided_by INTEGER REFERENCES users(id), created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE TABLE holidays(id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT UNIQUE NOT NULL, name TEXT NOT NULL, scope TEXT DEFAULT 'nacional');
CREATE TABLE notifications(id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT, message TEXT, employee_id INTEGER, dedupe TEXT UNIQUE, read INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE TABLE audit_logs(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, action TEXT, detail TEXT, ip TEXT, created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE TABLE company_settings(key TEXT PRIMARY KEY, value TEXT);
INSERT INTO company_settings VALUES ('timezone','Africa/Maputo'),('company','Minha Empresa'),('address',''),('contacts','');
INSERT INTO departments(name) VALUES ('Administração'),('Produção');
INSERT INTO work_schedules(name,start_time,end_time) VALUES ('Normal 08-17','08:00','17:00');
INSERT INTO work_schedules(name,start_time,end_time,work_days) VALUES ('Noturno 22-06','22:00','06:00','0,1,2,3,4,5,6');
