-- REVENANT migration 003 (milestone 2): CI runs and jobs, pull requests and issues of one collection.
-- All rows are per-collection observations, like tags and releases: a re-import adds a new collection with its
-- own rows and never changes an earlier one. Every table is insert-only.
--
-- A ci_run record is not a Git blob, so it is NOT stored in source_records (whose git_blob_sha is a required
-- 40-character blob SHA). Each run row holds its own canonical record text, SHA-256 digest and record ID.
-- source_records and its triggers are unchanged.

CREATE TABLE collection_ci_runs (
  collection_id TEXT NOT NULL REFERENCES collections(id),
  provider_id INTEGER NOT NULL CHECK (provider_id > 0),
  run_attempt INTEGER NOT NULL CHECK (run_attempt > 0),
  workflow_path TEXT NOT NULL,
  workflow_name TEXT NOT NULL,
  head_sha TEXT NOT NULL CHECK (length(head_sha) = 40),
  head_branch TEXT NOT NULL,
  event TEXT NOT NULL,
  status TEXT NOT NULL,
  conclusion TEXT,
  html_url TEXT NOT NULL,
  created_at TEXT NOT NULL,
  run_started_at TEXT,
  updated_at TEXT,
  jobs_state TEXT NOT NULL CHECK (jobs_state IN ('fetched', 'not_fetched', 'truncated', 'failed')),
  jobs_total INTEGER CHECK (jobs_total IS NULL OR jobs_total >= 0),
  -- The ci_run source record read by the evidence gate (kind 'ci_run', path actions/runs/<id>/attempts/<attempt>).
  -- Content-addressed: the same run observed with the same bytes at the same pin has the same record ID in every collection.
  record_id TEXT NOT NULL,
  record_content TEXT NOT NULL,
  record_digest TEXT NOT NULL CHECK (length(record_digest) = 64),
  PRIMARY KEY (collection_id, provider_id),
  UNIQUE (collection_id, record_id)
);
CREATE INDEX collection_ci_runs_by_sha ON collection_ci_runs (collection_id, head_sha);

CREATE TABLE collection_ci_jobs (
  collection_id TEXT NOT NULL,
  run_provider_id INTEGER NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  provider_id INTEGER NOT NULL CHECK (provider_id > 0),
  name TEXT NOT NULL,
  status TEXT NOT NULL,
  conclusion TEXT,
  started_at TEXT,
  completed_at TEXT,
  html_url TEXT NOT NULL,
  PRIMARY KEY (collection_id, run_provider_id, position),
  FOREIGN KEY (collection_id, run_provider_id) REFERENCES collection_ci_runs(collection_id, provider_id)
);

CREATE TABLE collection_pull_requests (
  collection_id TEXT NOT NULL REFERENCES collections(id),
  number INTEGER NOT NULL CHECK (number > 0),
  state TEXT NOT NULL,
  draft INTEGER NOT NULL CHECK (draft IN (0, 1)),
  title TEXT NOT NULL,
  title_truncated INTEGER NOT NULL CHECK (title_truncated IN (0, 1)),
  title_digest TEXT NOT NULL CHECK (length(title_digest) = 64),
  html_url TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  closed_at TEXT,
  merged_at TEXT,
  merge_commit_sha TEXT CHECK (merge_commit_sha IS NULL OR length(merge_commit_sha) = 40),
  head_sha TEXT NOT NULL CHECK (length(head_sha) = 40),
  base_ref TEXT NOT NULL,
  PRIMARY KEY (collection_id, number)
);

CREATE TABLE collection_issues (
  collection_id TEXT NOT NULL REFERENCES collections(id),
  number INTEGER NOT NULL CHECK (number > 0),
  state TEXT NOT NULL,
  title TEXT NOT NULL,
  title_truncated INTEGER NOT NULL CHECK (title_truncated IN (0, 1)),
  title_digest TEXT NOT NULL CHECK (length(title_digest) = 64),
  html_url TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  closed_at TEXT,
  PRIMARY KEY (collection_id, number)
);

-- HB-2.1 in one place: a pull request links to a commit only when it was merged and GitHub's merge_commit_sha
-- names a commit in this collection's window. An unmerged PR's merge_commit_sha (a test merge) never links.
CREATE VIEW collection_pr_links AS
SELECT pr.collection_id, pr.number, pr.merge_commit_sha AS sha
FROM collection_pull_requests pr
WHERE pr.merged_at IS NOT NULL
  AND pr.merge_commit_sha IS NOT NULL
  AND EXISTS (SELECT 1 FROM collection_commits c WHERE c.collection_id = pr.collection_id AND c.sha = pr.merge_commit_sha);

CREATE TRIGGER collection_ci_runs_no_update BEFORE UPDATE ON collection_ci_runs BEGIN SELECT RAISE(ABORT, 'collection observations are immutable'); END;
CREATE TRIGGER collection_ci_runs_no_delete BEFORE DELETE ON collection_ci_runs BEGIN SELECT RAISE(ABORT, 'collection observations are immutable'); END;
CREATE TRIGGER collection_ci_jobs_no_update BEFORE UPDATE ON collection_ci_jobs BEGIN SELECT RAISE(ABORT, 'collection observations are immutable'); END;
CREATE TRIGGER collection_ci_jobs_no_delete BEFORE DELETE ON collection_ci_jobs BEGIN SELECT RAISE(ABORT, 'collection observations are immutable'); END;
CREATE TRIGGER collection_pull_requests_no_update BEFORE UPDATE ON collection_pull_requests BEGIN SELECT RAISE(ABORT, 'collection observations are immutable'); END;
CREATE TRIGGER collection_pull_requests_no_delete BEFORE DELETE ON collection_pull_requests BEGIN SELECT RAISE(ABORT, 'collection observations are immutable'); END;
CREATE TRIGGER collection_issues_no_update BEFORE UPDATE ON collection_issues BEGIN SELECT RAISE(ABORT, 'collection observations are immutable'); END;
CREATE TRIGGER collection_issues_no_delete BEFORE DELETE ON collection_issues BEGIN SELECT RAISE(ABORT, 'collection observations are immutable'); END;
-- Rows may be added only to a running collection, so a finished collection's observations cannot grow later.
CREATE TRIGGER collection_ci_runs_running BEFORE INSERT ON collection_ci_runs WHEN (SELECT status FROM collections WHERE id = NEW.collection_id) IS NOT 'running' BEGIN SELECT RAISE(ABORT, 'observations are added only while a collection is running'); END;
CREATE TRIGGER collection_ci_jobs_running BEFORE INSERT ON collection_ci_jobs WHEN (SELECT status FROM collections WHERE id = NEW.collection_id) IS NOT 'running' BEGIN SELECT RAISE(ABORT, 'observations are added only while a collection is running'); END;
CREATE TRIGGER collection_pull_requests_running BEFORE INSERT ON collection_pull_requests WHEN (SELECT status FROM collections WHERE id = NEW.collection_id) IS NOT 'running' BEGIN SELECT RAISE(ABORT, 'observations are added only while a collection is running'); END;
CREATE TRIGGER collection_issues_running BEFORE INSERT ON collection_issues WHEN (SELECT status FROM collections WHERE id = NEW.collection_id) IS NOT 'running' BEGIN SELECT RAISE(ABORT, 'observations are added only while a collection is running'); END;
