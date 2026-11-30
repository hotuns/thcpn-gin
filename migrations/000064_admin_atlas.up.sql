ALTER TABLE wallboards
  ALTER COLUMN workspace_id DROP NOT NULL,
  ALTER COLUMN created_by DROP NOT NULL,
  ADD COLUMN created_by_admin uuid REFERENCES system_admins(id),
  ADD CONSTRAINT wallboards_owner_scope CHECK (
    (workspace_id IS NULL AND created_by IS NULL AND created_by_admin IS NOT NULL)
    OR (workspace_id IS NOT NULL AND created_by IS NOT NULL AND created_by_admin IS NULL)
  );
