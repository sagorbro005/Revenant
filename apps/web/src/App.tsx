import { useEffect, useRef } from 'react';
import { Link, useRoute } from './router.tsx';
import { Collection } from './pages/Collection.tsx';
import { Demo } from './pages/Demo.tsx';
import { Home } from './pages/Home.tsx';
import { SourceView } from './pages/SourceView.tsx';
import { FlaskIcon, LogoMark, SearchIcon, ShieldCheckIcon } from './components/Icons.tsx';

export function App() {
  const route = useRoute();
  const main = useRef<HTMLElement>(null);
  const progress = useRef<HTMLProgressElement>(null);
  const key = JSON.stringify(route);

  // Move focus to the page heading on navigation (not on line selection within the same file).
  const pageKey = route.name === 'record' ? `record:${route.recordId}` : key;
  useEffect(() => {
    const t = setTimeout(() => main.current?.querySelector<HTMLElement>('h1')?.focus(), 0);
    return () => clearTimeout(t);
  }, [pageKey]);

  // A decorative reading-progress line. It writes one CSS transform instead of setting React state on every scroll.
  useEffect(() => {
    const update = (): void => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const ratio = max <= 0 ? 0 : Math.min(1, Math.max(0, window.scrollY / max));
      if (progress.current !== null) progress.current.value = ratio;
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [pageKey]);

  return (
    <div className="app-shell">
      <a href="#main" className="skip">Skip to content</a>
      <progress ref={progress} className="scroll-progress" max={1} value={0} aria-hidden="true" />
      <header className="top">
        <div className="top-inner">
          <div className="top-brand">
            <Link to="/" className="brand" label="REVENANT home">
              <span className="brand-badge">
                <LogoMark size={20} />
              </span>
              <span className="brand-word">REVENANT</span>
            </Link>
            <span className="tagline">Evidence-gated resurrection</span>
          </div>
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
          <span className="status-pill" title="Static investigation only: imported code is never executed on host">
            <span className="status-dot" aria-hidden="true" />
            <ShieldCheckIcon size={13} />
            Read-only gate
          </span>
        </div>
      </header>
      <main id="main" ref={main} className="app-main">
        {route.name === 'home' && <Home />}
        {route.name === 'collection' && <Collection key={route.id} id={route.id} />}
        {route.name === 'record' && <SourceView recordId={route.recordId} collectionId={route.collectionId} lines={route.lines} />}
        {route.name === 'demo' && <Demo />}
        {route.name === 'not_found' && (
          <div className="panel not-found">
            <h1 tabIndex={-1}>Page not found</h1>
            <p className="hint">The requested route does not match any collection, record, or fixture workspace.</p>
            <p><Link to="/" className="button-link">Go to the start page</Link></p>
          </div>
        )}
      </main>
      <footer className="foot">
        <div className="foot-inner">
          <p className="foot-promise">Bring dead software back to life. Never resurrect a lie.</p>
          <p className="foot-sub">Read-only GitHub access · static analysis for imported repositories · every claim passes the evidence gate</p>
        </div>
      </footer>
    </div>
  );
}
