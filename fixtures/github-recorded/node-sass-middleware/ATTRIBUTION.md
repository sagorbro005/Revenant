# Attribution: recorded capture of sass/node-sass-middleware

This directory is a **recorded capture** of public GitHub API responses for
https://github.com/sass/node-sass-middleware. It is used as offline test input for REVENANT.
It is real third-party data. It is not a synthetic fixture, and it is not evidence that the project is broken.

| Field | Value |
|---|---|
| Repository | sass/node-sass-middleware (GitHub repository ID 18288647) |
| Captured at | 2026-11-22T15:10:46.407Z (first response) |
| Captured with | revenant-ingest 0.1, collector ingest/1, read-only GET requests to api.github.com, unauthenticated |
| Pinned commit | f6c19edc966b73805c16755aabd201eef4fcc377 (head of the default branch `master` at capture time) |
| Repository state at capture | archived, license reported by GitHub as MIT |
| Scope | Repository metadata, up to 100 commits (truncated at 100), 20 tags, 16 releases, and 6 files |

## What was captured

Each response body was parsed with the collector's schema before it was stored. Fields the collector does not use were not
recorded, including commit author emails, account logins and avatar URLs. Commit author names and dates, commit messages
and the six files below are public repository content and are kept. Commit messages can contain third-party text, for
example the public address support@github.com in Dependabot messages.

Files stored (git blob SHA verified against the tree at capture):

| Path | Git blob SHA | Bytes |
|---|---|---|
| `package.json` | 8ee1b067a5f5be4df29220aa392332095aeeb785 | 888 |
| `.github/workflows/ci.yml` | f9329e0b6ffefd8be85c26b4ccd7503367c48387 | 689 |
| `.github/workflows/publish.yml` | af4cf7085b67c3673fb3e83df5d24e759f8c6d59 | 858 |
| `README.md` | 76ba372842b7503d591f82ed988b0f8423925b52 | 5809 |
| `LICENSE` | 6856bceae7b64b0fff7574e30d89994694c840d6 | 1058 |
| `middleware.js` | b6cfdf2803f891dcbdaff75d58cd71c840bb2972 | 9978 |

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

- This capture is bounded. Issues, pull requests and CI runs were not collected.
- Rate-limit headers were recorded per response as `capturedRateLimit` for provenance only. They are never replayed as current limits.
- The capture says nothing about whether the project builds today. Reproducing a failure, if any, is a separate experiment.
