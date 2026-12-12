import React, { useState } from 'react';
import { TEXT, type Lang } from '../i18n.js';
import type { PublicAuthConfig } from '../auth.js';
import { TurnstileWidget } from '../components/TurnstileWidget.js';

interface SignUpPageProps {
  lang: Lang;
  config: PublicAuthConfig;
  onNavigate: (path: string) => void;
}

export const SignUpPage: React.FC<SignUpPageProps> = ({ lang, config, onNavigate }) => {
  const t = TEXT[lang];
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'signup' | 'confirm'>('signup');
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [resetSig, setResetSig] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLink = (e: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onNavigate(path);
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {
        email: email.trim(),
        password,
        displayName: displayName.trim(),
      };
      if (config.turnstileSiteKey) {
        body.turnstileToken = turnstileToken ?? '';
      }
      const res = await fetch('/api/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(typeof data.error === 'string' ? data.error : 'Sign up failed');
        if (config.turnstileSiteKey) setResetSig((n) => n + 1);
        setBusy(false);
        return;
      }
      if (config.emailEnabled) {
        setStep('confirm');
        setBusy(false);
      } else {
        onNavigate('/signin');
      }
    } catch {
      setError('Network error. Please try again.');
      setBusy(false);
    }
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/signup/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), code: code.trim() }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(typeof data.error === 'string' ? data.error : 'Invalid code');
        setBusy(false);
        return;
      }
      onNavigate('/signin');
    } catch {
      setError('Network error. Please try again.');
      setBusy(false);
    }
  };

  return (
    <main className="sheet-main">
      <section className="sheet-card">
        <h1 className="sheet-heading">{t.signUp}</h1>
        {step === 'signup' ? (
          <form className="sheet-form" onSubmit={handleSignUp}>
            <label htmlFor="signup-email" className="sheet-label">
              {t.email}
            </label>
            <input
              id="signup-email"
              type="email"
              className="sheet-input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
            />
            <label htmlFor="signup-password" className="sheet-label">
              {t.password}
            </label>
            <input
              id="signup-password"
              type="password"
              className="sheet-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              required
            />
            <label htmlFor="signup-name" className="sheet-label">
              {t.displayName}
            </label>
            <input
              id="signup-name"
              type="text"
              className="sheet-input"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              autoComplete="nickname"
              required
            />
            <TurnstileWidget
              siteKey={config.turnstileSiteKey}
              resetSignal={resetSig}
              onToken={setTurnstileToken}
            />
            <button type="submit" className="gold-button sheet-submit-btn" disabled={busy}>
              {t.signUp}
            </button>
            {error ? <p className="sheet-error">{error}</p> : null}
          </form>
        ) : (
          <form className="sheet-form" onSubmit={handleConfirm}>
            <label htmlFor="signup-code" className="sheet-label">
              {t.code}
            </label>
            <input
              id="signup-code"
              type="text"
              className="sheet-input"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoComplete="one-time-code"
              required
            />
            <button type="submit" className="gold-button sheet-submit-btn" disabled={busy}>
              {t.confirm}
            </button>
            {error ? <p className="sheet-error">{error}</p> : null}
          </form>
        )}
        <div className="sheet-links">
          <a href="/signin" className="sheet-link" onClick={(e) => handleLink(e, '/signin')}>
            {t.signIn}
          </a>
        </div>
      </section>
    </main>
  );
};
