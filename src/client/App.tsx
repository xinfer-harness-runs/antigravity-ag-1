import React, { useEffect, useState } from 'react';
import { getInitialLang, saveLang, type Lang } from './i18n.js';
import { NavBar } from './components/NavBar.js';
import { HomePage } from './pages/HomePage.js';
import { AboutPage } from './pages/AboutPage.js';
import { TablePage } from './pages/TablePage.js';

function getCurrentLocation(): { pathname: string; search: string } {
  return { pathname: window.location.pathname, search: window.location.search };
}

export const App: React.FC = () => {
  const [lang, setLang] = useState<Lang>(() => getInitialLang());
  const [loc, setLoc] = useState(() => getCurrentLocation());
  const [buildLabel, setBuildLabel] = useState('');

  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  }, [lang]);

  useEffect(() => {
    const onPopState = () => setLoc(getCurrentLocation());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data && typeof data.buildLabel === 'string') {
          setBuildLabel(data.buildLabel);
        }
      })
      .catch(() => {
        // ignore config fetch error
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const navigate = (path: string) => {
    window.history.pushState({}, '', path);
    setLoc(getCurrentLocation());
  };

  const toggleLang = () => {
    setLang((prev) => {
      const next: Lang = prev === 'en' ? 'zh' : 'en';
      saveLang(next);
      return next;
    });
  };

  const playMatch = loc.pathname.match(/^\/play\/([^/]+)$/);
  const params = new URLSearchParams(loc.search);
  const seatToken = params.get('token') ?? '';

  return (
    <div className="app-shell">
      <NavBar lang={lang} onToggleLang={toggleLang} buildLabel={buildLabel} onNavigate={navigate} />
      {loc.pathname === '/about' ? (
        <AboutPage lang={lang} />
      ) : playMatch && seatToken ? (
        <TablePage tableId={decodeURIComponent(playMatch[1])} token={seatToken} lang={lang} />
      ) : (
        <HomePage
          lang={lang}
          onStartTable={(tableId, token) =>
            navigate(`/play/${encodeURIComponent(tableId)}?token=${encodeURIComponent(token)}`)
          }
        />
      )}
    </div>
  );
};
