-- 070: the product is called Atlas. Renames a workspace that still has the old default; a name someone chose stays.
UPDATE settings SET value = json_set(value, '$.instance', 'Atlas') WHERE section = 'general' AND json_extract(value, '$.instance') = 'Ariat Systems';
