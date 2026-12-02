// Pure presentation logic derived only from API data. No facts are invented here.
import type { CollectionViewData } from '@revenant/contracts';

export const DRIFT_KINDS: ReadonlySet<string> = new Set(['runtime_mismatch', 'adapter_mismatch']);

export const ORIGIN_LABEL: Record<string, string> = {
  live_github: 'Live GitHub read',
  recorded_github: 'Recorded capture (replayed)',
  synthetic_fixture: 'SYNTHETIC fixture',
};

export const SOURCE_LABEL: Record<string, string> = {
  repository: 'Repository metadata',
  commits: 'Commits',
  tags: 'Tags',
  releases: 'Releases',
  files: 'Selected files',
  issues: 'Issues',
  pull_requests: 'Pull requests',
  ci_runs: 'CI runs',
  ci_jobs: 'CI job details',
};

export const STATE_LABEL: Record<string, string> = {
  complete: 'Complete',
  truncated: 'Truncated',
  partial: 'Partial',
  failed: 'Failed',
  not_collected: 'Not collected',
};

const NOT_COLLECTED_MEANS: Record<string, string> = {
  issues: 'Reported problems and maintainer discussion are unknown.',
  pull_requests: 'Proposed changes and review discussion are unknown.',
  ci_runs: 'Build and test history is unknown, so the last known good revision is unknown.',
  ci_jobs: 'Job results of CI runs are unknown, so no run can establish a last known good revision.',
  commits: 'Commit history is unknown.',
  tags: 'Tags are unknown.',
  releases: 'Releases are unknown.',
  files: 'File contents are unknown.',
  repository: 'Repository metadata is unknown.',
};

export interface Unknown {
  readonly topic: string;
  readonly text: string;
  readonly basis: string;
}

/** Everything this collection does not establish, derived from its own coverage and the documented limits of this version. */
export function unknowns(view: CollectionViewData): Unknown[] {
  const out: Unknown[] = [];
  if (view.status !== 'completed') {
    out.push({ topic: 'Everything', text: 'This collection did not complete, so nothing about the repository is established by it.', basis: `status ${view.status}` });
    return out;
  }
  for (const c of view.coverage) {
    const label = SOURCE_LABEL[c.source] ?? c.source;
    if (c.state === 'not_collected') out.push({ topic: label, text: `Not collected. ${c.note} ${NOT_COLLECTED_MEANS[c.source] ?? ''}`.trim(), basis: `coverage: ${c.source} not_collected` });
    else if (c.state === 'truncated') {
      out.push({ topic: label, text: `Only ${c.returned ?? 0} were collected (limit ${c.requested ?? '?'}). Anything older is unknown.`, basis: `coverage: ${c.source} truncated` });
    } else if (c.state === 'partial') {
      out.push({
        topic: label,
        text: c.source === 'files' ? `${view.omissions.length} selected input(s) were not stored. Their contents are unknown. See Omitted inputs.` : `Partly collected. ${c.note}`,
        basis: `coverage: ${c.source} partial`,
      });
    } else if (c.state === 'failed') {
      out.push({ topic: label, text: `Collection failed (${c.errorCode ?? 'unknown error'}). ${NOT_COLLECTED_MEANS[c.source] ?? ''}`.trim(), basis: `coverage: ${c.source} failed` });
    }
  }
  out.push({
    topic: 'Selected files only',
    text: `At most ${view.limits.files} files of up to ${Math.round(view.limits.fileBytes / 1024)} KiB were selected by fixed rules. Other files in the repository were not read.`,
    basis: 'collection limits',
  });
  out.push({
    topic: 'Analysis scope',
    text: 'REVENANT analyzes root Node.js/TypeScript files, root Python files (requirements.txt, pyproject.toml and top-level modules) and .github/workflows/ only. It did not analyze nested subfolder packages or other ecosystems; see the Selected files coverage note for any it detected.',
    basis: 'scope of this version',
  });
  out.push({ topic: 'File authorship', text: 'Unknown. Stored files have no author: file contents do not establish who wrote or approved them.', basis: 'records store author = null' });
  out.push({
    topic: 'Findings',
    text: 'Limited to fixed questions over the stored records only: imports of declared dependencies (Node.js and Python), the reason for an imported dependency, declared versus CI runtime (Node.js and Python), documented versus imported adapter (Sass compilers and SQL drivers), and the last known good CI run within the scanned history. Anything else is not analyzed.',
    basis: 'analyzer scope',
  });
  out.push({ topic: 'Current behaviour', text: 'No build, install or test was run for this repository. Whether it works today is unknown.', basis: 'static analysis only' });
  return out;
}

export function shortSha(sha: string | null): string {
  return sha === null ? 'unknown' : sha.slice(0, 12);
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${(n / 1024 / 1024).toFixed(1)} MiB`;
}

export function formatTime(iso: string | null): string {
  if (iso === null) return 'unknown';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : `${d.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}

/** Splits stored text into display lines without altering it. A final newline does not create an empty line. */
export function displayLines(content: string): string[] {
  const lines = content.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}
