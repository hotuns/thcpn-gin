DELETE FROM wallboards WHERE workspace_id IS NULL;
ALTER TABLE wallboards DROP CONSTRAINT wallboards_owner_scope, DROP COLUMN created_by_admin,
  ALTER COLUMN workspace_id SET NOT NULL, ALTER COLUMN created_by SET NOT NULL;
