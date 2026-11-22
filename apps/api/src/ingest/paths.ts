// Paths come from untrusted repository trees. They are used only as lookup keys and stored as data.
// They are never joined to a filesystem path.

const MAX_PATH_LENGTH = 512;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f]/;

export function isSafePath(path: unknown): path is string {
  if (typeof path !== 'string') return false;
  if (path.length === 0 || path.length > MAX_PATH_LENGTH) return false;
  if (path.startsWith('/') || path.includes('\\') || CONTROL.test(path)) return false;
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

/** Truncates a hostile path for storage in an omission record. */
export function displayPath(path: string): string {
  const cleaned = path.replace(/[^\x20-\x7e\u00a0-\uffff]/g, '\ufffd');
  return cleaned.length > 512 ? `${cleaned.slice(0, 509)}...` : cleaned;
}
