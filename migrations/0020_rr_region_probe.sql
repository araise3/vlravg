-- Region-transfer probes (docs/rr-collector-region-transfer.md): the saved
-- RR head a collector poll last offered for a probe, so a stale window
-- probes once per head. Apply before deploying the code that writes it.
ALTER TABLE rr_players ADD COLUMN region_probe_head TEXT;
