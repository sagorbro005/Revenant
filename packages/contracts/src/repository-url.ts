// Strict intake for public GitHub repository URLs.
// The parsed owner and name are only a lookup key. Later request URLs use the full name GitHub returns.

export type RepositoryUrlErrorCode =
  | 'not_a_string'
  | 'too_long'
  | 'invalid_characters'
  | 'percent_encoding'
  | 'not_https'
  | 'credentials'
  | 'port'
  | 'unsupported_host'
  | 'query_or_fragment'
  | 'missing_repository'
  | 'extra_path'
  | 'invalid_owner'
  | 'invalid_repository_name';

export type ParsedRepositoryUrl =
  | { readonly ok: true; readonly owner: string; readonly name: string }
  | { readonly ok: false; readonly code: RepositoryUrlErrorCode };

const MAX_URL_LENGTH = 200;
// GitHub user and organization names: 1 to 39 characters, alphanumeric or single hyphens, no leading or trailing hyphen.
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
const PRINTABLE_ASCII = /^[\x21-\x7e]+$/;

function fail(code: RepositoryUrlErrorCode): ParsedRepositoryUrl {
  return { ok: false, code };
}

export function parseRepositoryUrl(input: unknown): ParsedRepositoryUrl {
  if (typeof input !== 'string') return fail('not_a_string');
  if (input.length > MAX_URL_LENGTH) return fail('too_long');
  if (!PRINTABLE_ASCII.test(input) || input.includes('\\')) return fail('invalid_characters');
  if (input.includes('%')) return fail('percent_encoding');
  if (!input.startsWith('https://')) return fail('not_https');

  const rest = input.slice('https://'.length);
  const authorityEnd = rest.search(/[/?#]/);
  const authority = authorityEnd === -1 ? rest : rest.slice(0, authorityEnd);
  const afterAuthority = authorityEnd === -1 ? '' : rest.slice(authorityEnd);

  if (authority.includes('@')) return fail('credentials');
  if (authority.includes(':')) return fail('port');
  if (authority !== 'github.com') return fail('unsupported_host');
  if (afterAuthority.includes('?') || afterAuthority.includes('#')) return fail('query_or_fragment');
  if (!afterAuthority.startsWith('/')) return fail('missing_repository');

  const segments = afterAuthority.slice(1).split('/');
  if (segments.length > 1 && segments[segments.length - 1] === '') segments.pop();
  if (segments.length < 2) return fail('missing_repository');
  if (segments.length > 2) return fail('extra_path');

  const owner = segments[0] ?? '';
  let name = segments[1] ?? '';
  if (name.endsWith('.git')) name = name.slice(0, -'.git'.length);
  if (!OWNER.test(owner)) return fail('invalid_owner');
  if (!REPO.test(name) || name === '.' || name === '..') return fail('invalid_repository_name');
  return { ok: true, owner, name };
}
