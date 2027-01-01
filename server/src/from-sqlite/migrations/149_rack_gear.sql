-- Equipment in a rack that has no record of its own, and where one piece ends and the next begins.
ALTER TABLE rack_units ADD COLUMN kind TEXT NOT NULL DEFAULT '';  -- server, switch, patch …; a label without a kind is a reservation
ALTER TABLE rack_units ADD COLUMN base INTEGER NULL;              -- lowest unit of the piece; NULL: neighbours with the same content are one
