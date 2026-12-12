import React, { useCallback, useEffect, useState } from 'react';
import { getInitialLang, saveLang, type Lang } from './i18n.js';
import {
  authHeaders,
  loadStoredAuth,
  saveStoredAuth,
  type AuthUser,
  type PublicAuthConfig,
} from './auth.js';
import { NavBar } from './components/NavBar.js';
import { HomePage } from './pages/HomePage.js';
import { AboutPage } from './pages/AboutPage.js';
import { TablePage } from './pages/TablePage.js';
import { SignUpPage } from './pages/SignUpPage.js';
import { SignInPage } from './pages/SignInPage.js';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage.js';
import { PrivateTablePage } from './pages/PrivateTablePage.js';
import { voiceRoom } from './voiceRoom.js';

function getCurrentLocation(): { pathname: string; search: string } {
  return { pathname: window.location.pathname, search: window.location.search };
}

export const App: React.FC = () => {
  const [lang, setLang] = useState<Lang>(() => getInitialLang());
  const [loc, setLoc] = useState(() => getCurrentLocation());
  const [buildLabel, setBuildLabel] = useState('');
  const [authConfig, setAuthConfig] = useState<PublicAuthConfig>({
    emailEnabled: false,
    turnstileSiteKey: null,
  });
  const [auth, setAuth] = useState<AuthUser | null>(() => loadStoredAuth());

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
      .catch(() => {});

    fetch('/api/auth/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          setAuthConfig({
            emailEnabled: Boolean(data.emailEnabled),
            turnstileSiteKey: typeof data.turnstileSiteKey === 'string' ? data.turnstileSiteKey : null,
          });
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, []);

  // Validate stored auth token on mount
  useEffect(() => {
    if (!auth) return;
    let cancelled = false;
    fetch('/api/me', { headers: authHeaders(auth.token) })
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 401) {
          saveStoredAuth(null);
          setAuth(null);
        } else if (res.ok) {
          const me = (await res.json()) as {
            userId: string;
            email: string;
            displayName: string;
            rating: number;
          };
          const updated: AuthUser = { ...auth, ...me };
          saveStoredAuth(updated);
          setAuth(updated);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [auth?.token]);

  const navigate = useCallback((path: string) => {
    window.history.pushState({}, '', path);
    setLoc(getCurrentLocation());
  }, []);

  const handleSignedIn = useCallback((user: AuthUser) => {
    saveStoredAuth(user);
    setAuth(user);
  }, []);

  const toggleLang = () => {
    setLang((prev) => {
      const next: Lang = prev === 'en' ? 'zh' : 'en';
      saveLang(next);
      return next;
    });
  };

  const playMatch = loc.pathname.match(/^\/play\/([^/]+)$/);
  const tableMatch = loc.pathname.match(/^\/tables\/([^/]+)$/);
  const activeRouteTableId = playMatch
    ? decodeURIComponent(playMatch[1])
    : tableMatch
      ? decodeURIComponent(tableMatch[1])
      : null;

  useEffect(() => {
    const currentVoiceTable = voiceRoom.getSnapshot().tableId;
    if (currentVoiceTable && activeRouteTableId !== currentVoiceTable) {
      voiceRoom.leaveRoom();
    }
  }, [activeRouteTableId]);

  const params = new URLSearchParams(loc.search);
  const seatToken = params.get('token') ?? '';

  return (
    <div className="app-shell">
      <NavBar lang={lang} onToggleLang={toggleLang} buildLabel={buildLabel} onNavigate={navigate} />
      {loc.pathname === '/about' ? (
        <AboutPage lang={lang} />
      ) : loc.pathname === '/signup' ? (
        <SignUpPage lang={lang} config={authConfig} onNavigate={navigate} />
      ) : loc.pathname === '/signin' ? (
        <SignInPage lang={lang} config={authConfig} onSignedIn={handleSignedIn} onNavigate={navigate} />
      ) : loc.pathname === '/forgot-password' ? (
        <ForgotPasswordPage lang={lang} config={authConfig} onNavigate={navigate} />
      ) : tableMatch ? (
        <PrivateTablePage
          tableId={decodeURIComponent(tableMatch[1])}
          lang={lang}
          auth={auth}
          config={authConfig}
          onNavigate={navigate}
        />
      ) : playMatch && seatToken ? (
        <TablePage tableId={decodeURIComponent(playMatch[1])} token={seatToken} lang={lang} />
      ) : (
        <HomePage
          lang={lang}
          auth={auth}
          onStartTable={(tableId, token) =>
            navigate(`/play/${encodeURIComponent(tableId)}?token=${encodeURIComponent(token)}`)
          }
          onNavigate={navigate}
        />
      )}
    </div>
  );
};
