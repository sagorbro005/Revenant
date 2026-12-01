import { useEffect, useState } from 'react';

/**
 * Browser media-query state with a conservative fallback for tests and non-browser rendering.
 * The initial value is false, so existing semantic table markup remains the test/default representation.
 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(query);
    const update = (): void => setMatches(media.matches);
    update();
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, [query]);
  return matches;
}
