-- REVENANT ingestion schema, migration 001.
-- Immutable content (shared) is separate from collections (one row per import run).

CREATE TABLE repositories (
  id INTEGER PRIMARY KEY,
  provider_id TEXT NOT NULL UNIQUE,
  first_seen_at TEXT NOT NULL
);

CREATE TABLE snapshots (
  id TEXT PRIMARY KEY,
  repository_id INTEGER NOT NULL REFERENCES repositories(id),
  sha TEXT NOT NULL CHECK (length(sha) = 40),
  tree_sha TEXT NOT NULL CHECK (length(tree_sha) = 40),
  first_seen_at TEXT NOT NULL,
  UNIQUE (repository_id, sha)
);

CREATE TABLE commits (
  repository_id INTEGER NOT NULL REFERENCES repositories(id),
  sha TEXT NOT NULL CHECK (length(sha) = 40),
  author_name TEXT,
  author_date TEXT,
  committer_date TEXT,
  message TEXT NOT NULL,
  message_truncated INTEGER NOT NULL CHECK (message_truncated IN (0, 1)),
  message_digest TEXT NOT NULL,
  PRIMARY KEY (repository_id, sha)
);

-- Parent edges are immutable. Whether a parent is inside a collection's window is derived by a view.
CREATE TABLE commit_parents (
  repository_id INTEGER NOT NULL,
  sha TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  parent_sha TEXT NOT NULL CHECK (length(parent_sha) = 40),
  PRIMARY KEY (repository_id, sha, ordinal),
  FOREIGN KEY (repository_id, sha) REFERENCES commits(repository_id, sha)
);

-- File bytes at (snapshot, path). The classification of a file belongs to a collection, not to the record.
CREATE TABLE source_records (
  id TEXT PRIMARY KEY,
  repository_id INTEGER NOT NULL REFERENCES repositories(id),
  snapshot_id TEXT NOT NULL REFERENCES snapshots(id),
  snapshot_sha TEXT NOT NULL,
  path TEXT NOT NULL,
  content TEXT NOT NULL,
  content_digest TEXT NOT NULL,
  git_blob_sha TEXT NOT NULL CHECK (length(git_blob_sha) = 40),
  size_bytes INTEGER NOT NULL,
  UNIQUE (snapshot_id, path)
);
CREATE INDEX source_records_blob ON source_records (repository_id, git_blob_sha);

CREATE TABLE collections (
  id TEXT PRIMARY KEY,
  repo_key TEXT NOT NULL,
  repository_id INTEGER REFERENCES repositories(id),
  snapshot_id TEXT REFERENCES snapshots(id),
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'interrupted')),
  data_origin TEXT NOT NULL CHECK (data_origin IN ('live_github', 'recorded_github', 'synthetic_fixture')),
  collector_version TEXT NOT NULL,
  limits_json TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  captured_at TEXT,
  replay_source TEXT,
  repo_full_name TEXT,
  repo_default_branch TEXT,
  repo_archived INTEGER,
  repo_license_spdx TEXT,
  pinned_sha TEXT,
  completeness TEXT CHECK (completeness IN ('partial', 'complete')),
  -- Bounded collections are never repair inputs (IN-10). The database refuses any other value.
  suitable_for_repair INTEGER NOT NULL DEFAULT 0 CHECK (suitable_for_repair = 0),
  content_fingerprint TEXT,
  observation_fingerprint TEXT,
  outcome_fingerprint TEXT,
  requests_used INTEGER NOT NULL DEFAULT 0,
  rate_limit_observed_json TEXT,
  error_code TEXT,
  error_detail TEXT
);
CREATE UNIQUE INDEX collections_one_running ON collections (repo_key) WHERE status = 'running';
CREATE INDEX collections_by_repo ON collections (repository_id, pinned_sha);

CREATE TABLE collection_commits (
  collection_id TEXT NOT NULL REFERENCES collections(id),
  position INTEGER NOT NULL,
  repository_id INTEGER NOT NULL,
  sha TEXT NOT NULL,
  PRIMARY KEY (collection_id, sha),
  UNIQUE (collection_id, position),
  FOREIGN KEY (repository_id, sha) REFERENCES commits(repository_id, sha)
);

CREATE TABLE collection_tags (
  collection_id TEXT NOT NULL REFERENCES collections(id),
  name TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  PRIMARY KEY (collection_id, name)
);

CREATE TABLE collection_releases (
  collection_id TEXT NOT NULL REFERENCES collections(id),
  provider_id TEXT NOT NULL,
  tag_name TEXT NOT NULL,
  name TEXT,
  prerelease INTEGER NOT NULL,
  published_at TEXT,
  tag_commit_sha TEXT,
  observed_at TEXT NOT NULL,
  PRIMARY KEY (collection_id, provider_id)
);

CREATE TABLE collection_files (
  collection_id TEXT NOT NULL REFERENCES collections(id),
  record_id TEXT NOT NULL REFERENCES source_records(id),
  kind TEXT NOT NULL,
  selection_rule TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (collection_id, record_id)
);

CREATE TABLE omitted_inputs (
  collection_id TEXT NOT NULL REFERENCES collections(id),
  path TEXT NOT NULL,
  reason TEXT NOT NULL,
  size_bytes INTEGER,
  git_blob_sha TEXT,
  PRIMARY KEY (collection_id, path, reason)
);

CREATE TABLE coverage_entries (
  collection_id TEXT NOT NULL REFERENCES collections(id),
  source TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('complete', 'truncated', 'partial', 'failed', 'not_collected')),
  requested INTEGER,
  returned INTEGER,
  note TEXT NOT NULL,
  error_code TEXT,
  PRIMARY KEY (collection_id, source)
);

CREATE VIEW collection_commit_parents AS
SELECT cc.collection_id, cp.sha, cp.ordinal, cp.parent_sha,
       EXISTS (
         SELECT 1 FROM collection_commits x
         WHERE x.collection_id = cc.collection_id AND x.sha = cp.parent_sha
       ) AS parent_in_window
FROM collection_commits cc
JOIN commit_parents cp ON cp.repository_id = cc.repository_id AND cp.sha = cc.sha;

-- Immutability. Content tables and every collection child table are insert-only.
CREATE TRIGGER repositories_no_update BEFORE UPDATE ON repositories BEGIN SELECT RAISE(ABORT, 'repositories are immutable'); END;
CREATE TRIGGER repositories_no_delete BEFORE DELETE ON repositories BEGIN SELECT RAISE(ABORT, 'repositories are immutable'); END;
CREATE TRIGGER snapshots_no_update BEFORE UPDATE ON snapshots BEGIN SELECT RAISE(ABORT, 'snapshots are immutable'); END;
CREATE TRIGGER snapshots_no_delete BEFORE DELETE ON snapshots BEGIN SELECT RAISE(ABORT, 'snapshots are immutable'); END;
CREATE TRIGGER commits_no_update BEFORE UPDATE ON commits BEGIN SELECT RAISE(ABORT, 'commits are immutable'); END;
CREATE TRIGGER commits_no_delete BEFORE DELETE ON commits BEGIN SELECT RAISE(ABORT, 'commits are immutable'); END;
CREATE TRIGGER commit_parents_no_update BEFORE UPDATE ON commit_parents BEGIN SELECT RAISE(ABORT, 'commit parent edges are immutable'); END;
CREATE TRIGGER commit_parents_no_delete BEFORE DELETE ON commit_parents BEGIN SELECT RAISE(ABORT, 'commit parent edges are immutable'); END;
CREATE TRIGGER source_records_no_update BEFORE UPDATE ON source_records BEGIN SELECT RAISE(ABORT, 'source records are immutable'); END;
CREATE TRIGGER source_records_no_delete BEFORE DELETE ON source_records BEGIN SELECT RAISE(ABORT, 'source records are immutable'); END;
CREATE TRIGGER collection_commits_no_update BEFORE UPDATE ON collection_commits BEGIN SELECT RAISE(ABORT, 'collection membership is immutable'); END;
CREATE TRIGGER collection_commits_no_delete BEFORE DELETE ON collection_commits BEGIN SELECT RAISE(ABORT, 'collection membership is immutable'); END;
CREATE TRIGGER collection_tags_no_update BEFORE UPDATE ON collection_tags BEGIN SELECT RAISE(ABORT, 'collection observations are immutable'); END;
CREATE TRIGGER collection_tags_no_delete BEFORE DELETE ON collection_tags BEGIN SELECT RAISE(ABORT, 'collection observations are immutable'); END;
CREATE TRIGGER collection_releases_no_update BEFORE UPDATE ON collection_releases BEGIN SELECT RAISE(ABORT, 'collection observations are immutable'); END;
CREATE TRIGGER collection_releases_no_delete BEFORE DELETE ON collection_releases BEGIN SELECT RAISE(ABORT, 'collection observations are immutable'); END;
CREATE TRIGGER collection_files_no_update BEFORE UPDATE ON collection_files BEGIN SELECT RAISE(ABORT, 'collection membership is immutable'); END;
CREATE TRIGGER collection_files_no_delete BEFORE DELETE ON collection_files BEGIN SELECT RAISE(ABORT, 'collection membership is immutable'); END;
CREATE TRIGGER omitted_inputs_no_update BEFORE UPDATE ON omitted_inputs BEGIN SELECT RAISE(ABORT, 'omissions are immutable'); END;
CREATE TRIGGER omitted_inputs_no_delete BEFORE DELETE ON omitted_inputs BEGIN SELECT RAISE(ABORT, 'omissions are immutable'); END;
CREATE TRIGGER coverage_entries_no_update BEFORE UPDATE ON coverage_entries BEGIN SELECT RAISE(ABORT, 'coverage is immutable'); END;
CREATE TRIGGER coverage_entries_no_delete BEFORE DELETE ON coverage_entries BEGIN SELECT RAISE(ABORT, 'coverage is immutable'); END;
-- A collection may change only while it is running (to finish, fail or be marked interrupted).
CREATE TRIGGER collections_frozen BEFORE UPDATE ON collections WHEN OLD.status <> 'running' BEGIN SELECT RAISE(ABORT, 'finished collections are immutable'); END;
CREATE TRIGGER collections_no_delete BEFORE DELETE ON collections BEGIN SELECT RAISE(ABORT, 'collections are immutable'); END;
