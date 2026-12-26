-- Durable abuse protection shared by every serverless function instance.
BEGIN;

CREATE TABLE splitdvide_private.rate_limits (
  bucket text NOT NULL,
  window_start timestamptz NOT NULL,
  count integer NOT NULL CHECK (count > 0),
  PRIMARY KEY (bucket, window_start)
);
CREATE INDEX rate_limits_window ON splitdvide_private.rate_limits (window_start);

REVOKE ALL ON TABLE splitdvide_private.rate_limits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON splitdvide_private.rate_limits TO splitdvide_runtime;

ALTER TABLE splitdvide_private.rate_limits ENABLE ROW LEVEL SECURITY;
CREATE POLICY server_rate_limits ON splitdvide_private.rate_limits TO splitdvide_runtime
  USING (true) WITH CHECK (true);

COMMIT;
