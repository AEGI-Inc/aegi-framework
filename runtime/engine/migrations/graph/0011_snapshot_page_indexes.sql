CREATE INDEX IF NOT EXISTS idx_snap_objects_page ON snap_objects(snapshot_id, ord);
CREATE INDEX IF NOT EXISTS idx_snap_relations_page ON snap_relations(snapshot_id, ord);
CREATE INDEX IF NOT EXISTS idx_snap_links_page ON snap_links(snapshot_id, ord);
CREATE INDEX IF NOT EXISTS idx_snap_observations_page ON snap_observations(snapshot_id, ord);
CREATE INDEX IF NOT EXISTS idx_snap_evidence_links_page ON snap_evidence_links(snapshot_id, ord);
CREATE INDEX IF NOT EXISTS idx_snap_effective_access_page ON snap_effective_access(snapshot_id, ord);
CREATE INDEX IF NOT EXISTS idx_snap_findings_page ON snap_findings(snapshot_id, ord);
CREATE INDEX IF NOT EXISTS idx_snap_blast_radius_page ON snap_blast_radius(snapshot_id, ord);
