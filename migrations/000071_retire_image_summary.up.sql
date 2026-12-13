-- Keep the version rows referenced by historical executions and results.
UPDATE processing_processors SET enabled=false, updated_at=now() WHERE code='image_summary' AND enabled;
UPDATE processing_plans p SET status='disabled', updated_at=now()
WHERE p.status='published' AND EXISTS (
    SELECT 1 FROM processing_plan_versions v
    WHERE v.plan_id=p.id AND v.version=p.published_version AND v.processor_code='image_summary'
);
UPDATE processing_tasks t SET status='paused', updated_at=now()
WHERE t.status='active' AND EXISTS (
    SELECT 1 FROM processing_task_versions v
    WHERE v.task_id=t.id AND v.version=t.current_version AND v.processor_code='image_summary'
);
