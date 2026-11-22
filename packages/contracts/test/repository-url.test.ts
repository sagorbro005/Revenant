import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { COVERAGE_SOURCES, parseRepositoryUrl } from '../src/index.ts';

describe('parseRepositoryUrl: accepted forms', () => {
  const accepted: Array<[string, string, string]> = [
    ['https://github.com/sass/node-sass-middleware', 'sass', 'node-sass-middleware'],
    ['https://github.com/sass/node-sass-middleware/', 'sass', 'node-sass-middleware'],
    ['https://github.com/sass/node-sass-middleware.git', 'sass', 'node-sass-middleware'],
    ['https://github.com/a/b', 'a', 'b'],
    ['https://github.com/Some-Org/repo.with.dots_and-dash', 'Some-Org', 'repo.with.dots_and-dash'],
    ['https://github.com/a1-b2/.github', 'a1-b2', '.github'],
  ];
  for (const [input, owner, name] of accepted) {
    it(`accepts ${input}`, () => {
      assert.deepEqual(parseRepositoryUrl(input), { ok: true, owner, name });
    });
  }
});

describe('parseRepositoryUrl: rejected forms never reach the network', () => {
  const rejected: Array<[unknown, string]> = [
    [undefined, 'not_a_string'],
    [42, 'not_a_string'],
    [{ toString: () => 'https://github.com/a/b' }, 'not_a_string'],
    ['', 'invalid_characters'],
    [' https://github.com/a/b', 'invalid_characters'],
    ['https://github.com/a/b ', 'invalid_characters'],
    ['https://github.com/a/b\n', 'invalid_characters'],
    ['https://github.com/a\\b', 'invalid_characters'],
    ['http://github.com/a/b', 'not_https'],
    ['git://github.com/a/b', 'not_https'],
    ['github.com/a/b', 'not_https'],
    ['ssh://git@github.com/a/b', 'not_https'],
    ['https://user@github.com/a/b', 'credentials'],
    ['https://user:pw@github.com/a/b', 'credentials'],
    ['https://github.com@evil.test/a/b', 'credentials'],
    ['https://github.com:444/a/b', 'port'],
    ['https://github.com:443/a/b', 'port'],
    ['https://github.com.evil.test/a/b', 'unsupported_host'],
    ['https://www.github.com/a/b', 'unsupported_host'],
    ['https://api.github.com/repos/a/b', 'unsupported_host'],
    ['https://GitHub.com/a/b', 'unsupported_host'],
    ['https://gitlab.com/a/b', 'unsupported_host'],
    ['https://github.com/a/b?tab=readme', 'query_or_fragment'],
    ['https://github.com/a/b#readme', 'query_or_fragment'],
    ['https://github.com?x=1', 'query_or_fragment'],
    ['https://github.com', 'missing_repository'],
    ['https://github.com/', 'missing_repository'],
    ['https://github.com/a', 'missing_repository'],
    ['https://github.com/a/', 'missing_repository'],
    ['https://github.com/a/b/issues', 'extra_path'],
    ['https://github.com/a/b/tree/main', 'extra_path'],
    ['https://github.com/a/b//', 'extra_path'],
    ['https://github.com//a/b', 'extra_path'],
    ['https://github.com/a%2Fb/c', 'percent_encoding'],
    ['https://github.com/%2e%2e/b', 'percent_encoding'],
    ['https://github.com/a/%2e%2e', 'percent_encoding'],
    ['https://github.com/\u0430/b', 'invalid_characters'], // Cyrillic a
    ['https://github.com/a/b\u200b', 'invalid_characters'], // zero-width space
    ['https://github.com/-a/b', 'invalid_owner'],
    ['https://github.com/a-/b', 'invalid_owner'],
    ['https://github.com/a--b/c', 'invalid_owner'],
    ['https://github.com/' + 'a'.repeat(40) + '/b', 'invalid_owner'],
    ['https://github.com/a/..', 'invalid_repository_name'],
    ['https://github.com/a/.', 'invalid_repository_name'],
    ['https://github.com/a/.git', 'invalid_repository_name'],
    ['https://github.com/a/b c', 'invalid_characters'],
    ['https://github.com/a/' + 'b'.repeat(101), 'invalid_repository_name'],
    ['https://github.com/a/' + 'b'.repeat(250), 'too_long'],
  ];
  for (const [input, code] of rejected) {
    it(`rejects ${JSON.stringify(input)?.slice(0, 60)} as ${code}`, () => {
      assert.deepEqual(parseRepositoryUrl(input), { ok: false, code });
    });
  }
});

describe('coverage sources', () => {
  it('lists the eight sources, three of which are not collected in milestone 1', () => {
    assert.deepEqual([...COVERAGE_SOURCES], [
      'repository', 'commits', 'tags', 'releases', 'files', 'issues', 'pull_requests', 'ci_runs',
    ]);
  });
});
