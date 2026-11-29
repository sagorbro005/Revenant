# Attribution: recorded capture of sass/node-sass-middleware (milestone 2)

This directory is a **recorded capture** of public GitHub API responses for
https://github.com/sass/node-sass-middleware. It is used as offline test input for REVENANT.
It is real third-party data. It is not a synthetic fixture, and it is not evidence that the project is broken.
The earlier capture in `../node-sass-middleware` (collector ingest/1) is kept unchanged; it has no CI, pull request or issue responses.

| Field | Value |
|---|---|
| Repository | sass/node-sass-middleware (GitHub repository ID 18288647) |
| Captured at | 2026-11-29T07:13:22.953Z (first response) |
| Captured with | revenant-ingest/0.1 collector ingest/2, read-only GET requests to api.github.com, unauthenticated |
| Requests | 15 GET requests in total (6 metadata, 6 blobs, 1 workflow-run list, 1 pull-request list, 1 issue list) |
| Pinned commit | f6c19edc966b73805c16755aabd201eef4fcc377 (head of the default branch `master` at capture time) |
| Repository state at capture | archived, license reported by GitHub as MIT |
| Scope | Repository metadata, up to 100 commits (truncated at 100), 20 tags, 16 releases, 6 files, one page of push workflow runs on `master` (GitHub reported 0 runs), one page of 50 pull requests (truncated), one page of 50 issue-list items (26 issues stored, 24 pull requests excluded, truncated) |

## What was captured

Each response body was parsed with the collector's schema before it was stored. Fields the collector does not use were not
recorded, including commit author emails, account logins, avatar URLs, workflow actors and head-commit authors, and
pull request and issue bodies, users, labels and assignees. Pull requests keep number, state, draft flag, title, URL,
timestamps, merge time, merge commit SHA, head SHA and base branch name. Issues keep number, state, title, URL,
timestamps and only the presence of a `pull_request` field. Commit author names and dates, commit messages, titles and
the six files are public repository content and are kept. Commit messages can contain third-party text, for example
the public address support@github.com in Dependabot messages. Titles are untrusted text and are never followed.

GitHub returned no workflow runs for push events on `master` (total_count 0). REVENANT therefore reports last known good
as NO EVIDENCE for this capture. That says only that no run was listed; it does not say the project never had CI.

Files stored (git blob SHA verified against the tree at capture) are the same six files, with the same blob SHAs, as in
`../node-sass-middleware/ATTRIBUTION.md`.

## License

The repository's LICENSE file at the pinned commit is reproduced below exactly as stored. It is the MIT License.
The captured file contents and commit metadata are redistributed here under that license, with this notice.

```text
Copyright (c) 2014 Andrew Nesbitt

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## Limits

- This capture is bounded: one page of up to 50 push workflow runs on `master` (GitHub reported 0, so no job details were requested), one page of 50 pull requests and one page of 50 issue-list items. The pull request and issue pages were truncated: more exist. Pull request and issue bodies, comments, reviews, labels, users, run logs and artifacts were not collected.
- Rate-limit headers were recorded per response as `capturedRateLimit` for provenance only. They are never replayed as current limits.
- The capture says nothing about whether the project builds today. Reproducing a failure, if any, is a separate experiment.
