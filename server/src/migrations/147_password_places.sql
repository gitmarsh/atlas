-- Where a synced login was when it was last seen ("collection:x folder:y"), and whether its copy is kept although the
-- login is gone. Many that vanish from one place at once were most likely hidden from the account, not deleted.
ALTER TABLE password_links ADD COLUMN places TEXT NOT NULL DEFAULT '';
ALTER TABLE password_links ADD COLUMN held INTEGER NOT NULL DEFAULT 0;
