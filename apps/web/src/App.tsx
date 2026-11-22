import { useEffect, useRef } from 'react';
import { Link, useRoute } from './router.tsx';
import { Collection } from './pages/Collection.tsx';
import { Demo } from './pages/Demo.tsx';
import { Home } from './pages/Home.tsx';
import { SourceView } from './pages/SourceView.tsx';

export function App() {
  const route = useRoute();
  const main = useRef<HTMLElement>(null);
  const key = JSON.stringify(route);

  // Move focus to the page heading on navigation (not on line selection within the same file).
  const pageKey = route.name === 'record' ? `record:${route.recordId}` : key;
  useEffect(() => {
    const t = setTimeout(() => main.current?.querySelector<HTMLElement>('h1')?.focus(), 0);
    return () => clearTimeout(t);
  }, [pageKey]);

  return (
    <>
      <a href="#main" className="skip">Skip to content</a>
      <header className="top">
        <Link to="/" className="brand">REVENANT</Link>
        <nav aria-label="Main">
          <Link to="/">Investigate</Link>
          <Link to="/demo">Controlled repair demo</Link>
        </nav>
      </header>
      <main id="main" ref={main}>
        {route.name === 'home' && <Home />}
        {route.name === 'collection' && <Collection key={route.id} id={route.id} />}
        {route.name === 'record' && <SourceView recordId={route.recordId} collectionId={route.collectionId} lines={route.lines} />}
        {route.name === 'demo' && <Demo />}
        {route.name === 'not_found' && (
          <>
            <h1 tabIndex={-1}>Page not found</h1>
            <p><Link to="/">Go to the start page</Link></p>
          </>
        )}
      </main>
      <footer className="foot">
        <p>Bring dead software back to life. Never resurrect a lie.</p>
      </footer>
    </>
  );
}
