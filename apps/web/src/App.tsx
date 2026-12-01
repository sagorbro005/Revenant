import { useEffect, useRef } from 'react';
import { Link, useRoute } from './router.tsx';
import { Collection } from './pages/Collection.tsx';
import { Demo } from './pages/Demo.tsx';
import { Home } from './pages/Home.tsx';
import { SourceView } from './pages/SourceView.tsx';
import { FlaskIcon, LogoMark, SearchIcon } from './components/Icons.tsx';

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
        <div className="top-inner">
          <Link to="/" className="brand" label="REVENANT home">
            <LogoMark />
            <span>REVENANT</span>
          </Link>
          <span className="tagline">Evidence-gated resurrection</span>
          <nav aria-label="Main" className="nav-pills">
            <Link to="/" current={route.name === 'home' || route.name === 'collection' || route.name === 'record'}>
              <SearchIcon size={15} />
              Investigate
            </Link>
            <Link to="/demo" current={route.name === 'demo'}>
              <FlaskIcon size={15} />
              Try a sample repair
            </Link>
          </nav>
        </div>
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
        <p className="foot-sub">Read-only GitHub access · static analysis for imported repositories · every claim passes the evidence gate</p>
      </footer>
    </>
  );
}
