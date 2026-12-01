// Minimal History API router: four routes, no dependency.
import { useEffect, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';

export type Route =
  | { readonly name: 'home' }
  | { readonly name: 'collection'; readonly id: string }
  | { readonly name: 'record'; readonly recordId: string; readonly collectionId: string | null; readonly lines: readonly [number, number] | null }
  | { readonly name: 'demo' }
  | { readonly name: 'not_found' };

const ID = '[a-z]{3,4}_[0-9a-f]{24}';

export function parseLines(value: string | null): [number, number] | null {
  if (value === null) return null;
  const m = /^(\d{1,6})(?:-(\d{1,6}))?$/.exec(value);
  if (m === null) return null;
  const a = Number(m[1]);
  const b = m[2] === undefined ? a : Number(m[2]);
  if (a < 1 || b < a) return null;
  return [a, b];
}

export function matchRoute(pathname: string, search: string): Route {
  const params = new URLSearchParams(search);
  if (pathname === '/' || pathname === '') return { name: 'home' };
  if (pathname === '/demo') return { name: 'demo' };
  const c = new RegExp(`^/collections/(${ID})$`).exec(pathname);
  if (c !== null) return { name: 'collection', id: c[1]! };
  const r = new RegExp(`^/records/(${ID})$`).exec(pathname);
  if (r !== null) {
    const col = params.get('collection');
    return { name: 'record', recordId: r[1]!, collectionId: col !== null && new RegExp(`^${ID}$`).test(col) ? col : null, lines: parseLines(params.get('lines')) };
  }
  return { name: 'not_found' };
}

export function navigate(to: string, replace = false): void {
  if (replace) window.history.replaceState(null, '', to);
  else window.history.pushState(null, '', to);
  window.dispatchEvent(new Event('revenant:navigate'));
}

export function useRoute(): Route {
  const read = (): Route => matchRoute(window.location.pathname, window.location.search);
  const [route, setRoute] = useState<Route>(read);
  useEffect(() => {
    const update = (): void => setRoute(read());
    window.addEventListener('popstate', update);
    window.addEventListener('revenant:navigate', update);
    return () => {
      window.removeEventListener('popstate', update);
      window.removeEventListener('revenant:navigate', update);
    };
  }, []);
  return route;
}

export function Link({ to, children, className, current = false, label }: { to: string; children: ReactNode; className?: string; current?: boolean; label?: string }) {
  const onClick = (e: MouseEvent<HTMLAnchorElement>): void => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(to);
  };
  return (
    <a href={to} onClick={onClick} className={className} aria-current={current ? 'page' : undefined} aria-label={label}>
      {children}
    </a>
  );
}
