CREATE TABLE rotations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, cycle_start TEXT NOT NULL, pattern TEXT NOT NULL); -- ex.: "1,1,2,2,F,F" (ids de horários; F = folga)
ALTER TABLE employees ADD COLUMN photo_url TEXT;
ALTER TABLE employees ADD COLUMN rotation_id INTEGER REFERENCES rotations(id);
ALTER TABLE employees ADD COLUMN rotation_offset INTEGER DEFAULT 0;
INSERT INTO company_settings VALUES ('logo',''),('telegram_chat_id',''),('notify_emails',''),('consecutive_alert','3');
