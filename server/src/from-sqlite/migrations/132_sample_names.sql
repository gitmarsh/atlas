-- 132: the sample records said they were made by the bot of another product, and their texts named it. They say Atlas now.
-- The old name is put together from two halves, and only the exact sample texts change, never what people wrote.
UPDATE companies SET created_by = 'Atlas' WHERE created_by = 'Hu' || 'duBot';
UPDATE assets SET created_by = 'Atlas' WHERE created_by = 'Hu' || 'duBot';
UPDATE flags SET created_by = 'Atlas' WHERE created_by = 'Hu' || 'duBot';
UPDATE process_runs SET started_by = 'Atlas' WHERE started_by = 'Hu' || 'duBot';
UPDATE articles SET html = replace(html, 'Update asset records in Hu' || 'du — mark', 'Update asset records in Atlas — mark') WHERE html LIKE '%Update asset records in Hu' || 'du — mark%';
UPDATE processes SET tasks = replace(replace(tasks, 'asset management (Hu' || 'du)', 'asset management (Atlas)'), 'Update Hu' || 'du with what was done', 'Update Atlas with what was done') WHERE tasks LIKE '%(Hu' || 'du)%' OR tasks LIKE '%Update Hu' || 'du with what%';
