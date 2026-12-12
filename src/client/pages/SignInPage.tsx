import React, { useState } from 'react';
import { TEXT, type Lang } from '../i18n.js';
import { authHeaders, type AuthUser, type PublicAuthConfig } from '../auth.js';
import { TurnstileWidget } from '../components/TurnstileWidget.js';

interface SignInPageProps {
  lang: Lang;
  config: PublicAuthConfig;
  onSignedIn: (user: AuthUser) => void;
  onNavigate: (path: string) => void;
}

export const SignInPage: React.FC<SignInPageProps> = ({ lang, config, onSignedIn, onNavigate }) => {
  const t = TEXT[lang];
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [resetSig, setResetSig] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLink = (e: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onNavigate(path);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { email: email.trim(), password };
      if (config.turnstileSiteKey) {
        body.turnstileToken = turnstileToken ?? '';
      }
      const res = await fetch('/api/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(typeof data.error === 'string' ? data.error : 'Sign in failed');
        if (config.turnstileSiteKey) setResetSig((n) => n + 1);
        setBusy(false);
        return;
      }
      const { token, userId } = (await res.json()) as { token: string; userId: string };
      let displayName = '';
      let rating = 1500;
      const meRes = await fetch('/api/me', { headers: authHeaders(token) });
      if (meRes.ok) {
        const me = (await meRes.json()) as { displayName: string; rating: number };
        displayName = me.displayName;
        rating = me.rating;
      }
      onSignedIn({ token, userId, email: email.trim().toLowerCase(), displayName, rating });
      onNavigate('/');
    } catch {
      setError('Network error. Please try again.');
      setBusy(false);
    }
  };

  return (
    <main className="sheet-main">
      <section className="sheet-card">
        <h1 className="sheet-heading">{t.signIn}</h1>
        <form className="sheet-form" onSubmit={handleSubmit}>
          <label htmlFor="signin-email" className="sheet-label">
            {t.email}
          </label>
          <input
            id="signin-email"
            type="email"
            className="sheet-input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            required
          />
          <label htmlFor="signin-password" className="sheet-label">
            {t.password}
          </label>
          <input
            id="signin-password"
            type="password"
            className="sheet-input"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
          <TurnstileWidget
            siteKey={config.turnstileSiteKey}
            resetSignal={resetSig}
            onToken={setTurnstileToken}
          />
          <button type="submit" className="gold-button sheet-submit-btn" disabled={busy}>
            {t.signIn}
          </button>
          {error ? <p className="sheet-error">{error}</p> : null}
        </form>
        <div className="sheet-links">
          <a href="/signup" className="sheet-link" onClick={(e) => handleLink(e, '/signup')}>
            {t.signUp}
          </a>
          {config.emailEnabled ? (
            <a
              href="/forgot-password"
              className="sheet-link"
              onClick={(e) => handleLink(e, '/forgot-password')}
            >
              {t.forgotPassword}
            </a>
          ) : null}
        </div>
      </section>
    </main>
  );
};
