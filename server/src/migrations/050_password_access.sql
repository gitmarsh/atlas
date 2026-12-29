-- 050: which clients' passwords a user may use. Administrators see all of them. Everyone else sees none until a
-- group says so: "allow" groups add clients, "deny" groups take them away again and win.
ALTER TABLE groups ADD COLUMN all_clients INTEGER NOT NULL DEFAULT 0;   -- 1: every client, also future ones

CREATE TABLE group_clients (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, client_id)
);
