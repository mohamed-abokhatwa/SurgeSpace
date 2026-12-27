-- Free one-year licences for students and teachers, and what they tell us.
-- Nothing existing is rebuilt: the licences table keeps its rows and its rules, and only gains a column (the table cannot be
-- replaced safely, because removing it would also remove the computers bound to every licence).
ALTER TABLE licences ADD COLUMN kind TEXT NOT NULL DEFAULT '';   -- 'academic', or empty for one that was sold
CREATE TABLE IF NOT EXISTS academics (
  email TEXT PRIMARY KEY,               -- lower case; one person, one licence
  name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT '',        -- student | teacher
  university TEXT NOT NULL DEFAULT '',
  field TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  machine TEXT NOT NULL DEFAULT '',     -- the computer the application came from, empty from the website
  status TEXT NOT NULL,                 -- unconfirmed | waiting | active | refused
  how TEXT NOT NULL DEFAULT '',         -- email (recognised university) | seller
  licence_id INTEGER,
  created TEXT NOT NULL,
  confirmed TEXT NOT NULL DEFAULT '',   -- when the e-mail was last proved; empty = never
  renewed TEXT NOT NULL DEFAULT '',
  moved TEXT NOT NULL DEFAULT '',       -- when a computer was last replaced by its owner
  pending TEXT NOT NULL DEFAULT '',     -- what was typed with the code under way (JSON)
  code_hash TEXT NOT NULL DEFAULT '',
  code_until INTEGER NOT NULL DEFAULT 0,
  code_tries INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS universities (domain TEXT PRIMARY KEY, added TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS counts (key TEXT NOT NULL, day TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (key, day));
ALTER TABLE feedback ADD COLUMN kind TEXT NOT NULL DEFAULT '';
ALTER TABLE feedback ADD COLUMN rating INTEGER NOT NULL DEFAULT 0;
ALTER TABLE feedback ADD COLUMN missing TEXT NOT NULL DEFAULT '';
ALTER TABLE feedback ADD COLUMN difficult TEXT NOT NULL DEFAULT '';
ALTER TABLE feedback ADD COLUMN course TEXT NOT NULL DEFAULT '';
