-- Travellers can say a venue's category is wrong and suggest the right one. Additive only: no existing table changes.
-- One report per person per venue (a new report replaces their old one). 3 matching reports correct the label.
CREATE TABLE IF NOT EXISTS category_reports (
  id INTEGER PRIMARY KEY,
  venue_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  suggested TEXT NOT NULL,
  ts INTEGER NOT NULL,
  UNIQUE (venue_id, user_id)
);
CREATE INDEX IF NOT EXISTS category_reports_venue ON category_reports(venue_id);
