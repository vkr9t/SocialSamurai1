import React, { Suspense, lazy, useEffect, useRef } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { MarketingSite } from './components/Site/MarketingSite';
import { AuthDialog } from './components/Auth';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CookieBanner } from './components/CookieBanner';

const AppShell = lazy(() => import('./AppShell'));

const AppLoading: React.FC = () => (
  <div className="flex min-h-screen items-center justify-center bg-[#111111]" role="status">
    <img src="/brand/mark.webp" alt="" className="h-12 w-12 animate-pulse" />
    <span className="sr-only">Loading SocialSamurai…</span>
  </div>
);

const AppContent: React.FC = () => {
  const { currentView, setCurrentView } = useApp();
  const inApp = currentView !== 'landing';
  const pushed = useRef(false);

  // Give the browser Back button a sensible target: app -> marketing site.
  useEffect(() => {
    if (inApp && !pushed.current) {
      window.history.pushState({ ss: 'app' }, '', window.location.pathname);
      pushed.current = true;
    }
    if (!inApp) pushed.current = false;
  }, [inApp]);

  useEffect(() => {
    const onPop = () => {
      if (pushed.current) {
        pushed.current = false;
        setCurrentView('landing');
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [setCurrentView]);

  return (
    <>
      {/* Moving to another view clears a crash */}
      <ErrorBoundary resetKey={currentView} onHome={() => setCurrentView('landing')}>
        {currentView === 'landing' ? (
          <MarketingSite />
        ) : (
          <Suspense fallback={<AppLoading />}>
            <AppShell />
          </Suspense>
        )}
      </ErrorBoundary>
      <AuthDialog />
      <CookieBanner />
    </>
  );
};

export function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <AppContent />
      </AppProvider>
    </ErrorBoundary>
  );
}

export default App;
