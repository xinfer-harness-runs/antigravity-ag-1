import React, { useState } from 'react';
import { TEXT, type Lang } from '../i18n.js';

interface HomePageProps {
  lang: Lang;
  onStartTable: (tableId: string, token: string) => void;
}

export const HomePage: React.FC<HomePageProps> = ({ lang, onStartTable }) => {
  const t = TEXT[lang];
  const [displayName, setDisplayName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/quick-start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: displayName.trim() || 'Player' }),
      });
      if (!res.ok) {
        throw new Error('Failed to start table');
      }
      const data = (await res.json()) as { tableId: string; seatToken: string };
      onStartTable(data.tableId, data.seatToken);
    } catch {
      setError(lang === 'zh' ? '开桌失败，请重试。' : 'Could not start a table. Please try again.');
      setBusy(false);
    }
  };

  return (
    <main className="home-main">
      <section className="felt-panel">
        <div className="felt-inner-border" aria-hidden="true" />
        <div className="home-cards" aria-hidden="true">
          <div className="deco-card deco-card-1">
            <span className="deco-rank">K</span>
            <span className="deco-suit">♠</span>
          </div>
          <div className="deco-card deco-card-2 deco-red">
            <span className="deco-rank">2</span>
            <span className="deco-suit">♥</span>
          </div>
          <div className="deco-card deco-card-3">
            <span className="deco-rank">A</span>
            <span className="deco-suit">♣</span>
          </div>
        </div>
        <div className="home-left">
          <h1 className="home-heading">{t.brand}</h1>
          <p className="home-sub">{t.brandSub}</p>
          <p className="home-tagline">{t.homeTagline}</p>
          <form className="home-form" onSubmit={handleSubmit}>
            <label htmlFor="display-name-input" className="home-label">
              {t.displayName}
            </label>
            <input
              id="display-name-input"
              type="text"
              className="home-input"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder={lang === 'zh' ? '输入昵称' : 'Enter your name'}
              autoComplete="nickname"
            />
            <button type="submit" className="gold-button home-start-btn" disabled={busy}>
              {busy ? t.starting : t.startWithBots}
            </button>
            {error ? <p className="home-error">{error}</p> : null}
          </form>
        </div>
      </section>
    </main>
  );
};
