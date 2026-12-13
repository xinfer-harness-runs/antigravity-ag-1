import React, { useState } from 'react';
import { TEXT, type Lang } from '../i18n.js';
import type { PublicAuthConfig } from '../auth.js';
import { TurnstileWidget } from '../components/TurnstileWidget.js';

interface ForgotPasswordPageProps {
  lang: Lang;
  config: PublicAuthConfig;
  onNavigate: (path: string) => void;
}

export const ForgotPasswordPage: React.FC<ForgotPasswordPageProps> = ({ lang, config, onNavigate }) => {
  const t = TEXT[lang];
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [step, setStep] = useState<'request' | 'reset'>('request');
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [resetSig, setResetSig] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLink = (e: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onNavigate(path);
  };

  const handleSendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { email: email.trim() };
      if (config.turnstileSiteKey) {
        body.turnstileToken = turnstileToken ?? '';
      }
      const res = await fetch('/api/password/forgot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(typeof data.error === 'string' ? data.error : 'Could not send code');
        if (config.turnstileSiteKey) setResetSig((n) => n + 1);
        setBusy(false);
        return;
      }
      setStep('reset');
      setBusy(false);
    } catch {
      setError('Network error. Please try again.');
      setBusy(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/password/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          code: code.trim(),
          password: newPassword,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(typeof data.error === 'string' ? data.error : 'Could not reset password');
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
        <h1 className="sheet-heading">{t.resetPassword}</h1>
        {!config.emailEnabled ? (
          <p className="sheet-muted">{t.passwordResetUnavailable}</p>
        ) : step === 'request' ? (
          <form className="sheet-form" onSubmit={handleSendCode}>
            <label htmlFor="forgot-email" className="sheet-label">
              {t.email}
            </label>
            <input
              id="forgot-email"
              type="email"
              className="sheet-input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
            />
            <TurnstileWidget
              siteKey={config.turnstileSiteKey}
              resetSignal={resetSig}
              onToken={setTurnstileToken}
            />
            <button type="submit" className="gold-button sheet-submit-btn" disabled={busy}>
              {t.sendCode}
            </button>
            {error ? <p className="sheet-error">{error}</p> : null}
          </form>
        ) : (
          <form className="sheet-form" onSubmit={handleReset}>
            <label htmlFor="reset-code" className="sheet-label">
              {t.code}
            </label>
            <input
              id="reset-code"
              type="text"
              className="sheet-input"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoComplete="one-time-code"
              required
            />
            <label htmlFor="reset-new-password" className="sheet-label">
              {t.newPassword}
            </label>
            <input
              id="reset-new-password"
              type="password"
              className="sheet-input"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              required
            />
            <button type="submit" className="gold-button sheet-submit-btn" disabled={busy}>
              {t.resetPassword}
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
