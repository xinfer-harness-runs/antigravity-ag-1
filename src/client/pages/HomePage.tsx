import React, { useEffect, useState } from 'react';
import { TEXT, type Lang } from '../i18n.js';
import { authHeaders, type AuthUser } from '../auth.js';
import { voiceRoom } from '../voiceRoom.js';

interface InvitationItem {
  tableId: string;
  creatorId: string;
  creatorName: string;
}

interface HomePageProps {
  lang: Lang;
  auth: AuthUser | null;
  onStartTable: (tableId: string, token: string) => void;
  onNavigate: (path: string) => void;
}

export const HomePage: React.FC<HomePageProps> = ({ lang, auth, onStartTable, onNavigate }) => {
  const t = TEXT[lang];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [micAlert, setMicAlert] = useState(false);
  const [roomVoice, setRoomVoice] = useState(true);
  const [invitations, setInvitations] = useState<InvitationItem[]>([]);

  useEffect(() => {
    if (!auth) {
      setInvitations([]);
      return;
    }
    let cancelled = false;
    const loadInvitations = async () => {
      try {
        const res = await fetch('/api/invitations', { headers: authHeaders(auth.token) });
        if (!cancelled && res.ok) {
          const data = (await res.json()) as InvitationItem[];
          setInvitations(data);
        }
      } catch {
        // ignore polling errors
      }
    };
    void loadInvitations();
    const id = window.setInterval(() => {
      void loadInvitations();
    }, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [auth]);

  const handleLink = (e: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onNavigate(path);
  };

  const handleStartWithBots = async () => {
    if (!auth || busy) return;
    setBusy(true);
    setError(null);
    setMicAlert(false);
    try {
      const res = await fetch('/api/tables', {
        method: 'POST',
        headers: authHeaders(auth.token),
        body: JSON.stringify({ private: false }),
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

  const handleCreatePrivate = async () => {
    if (!auth || busy) return;
    setBusy(true);
    setError(null);
    setMicAlert(false);
    try {
      if (roomVoice) {
        const ok = await voiceRoom.acquireMicrophone();
        if (!ok) {
          setMicAlert(true);
          setBusy(false);
          return;
        }
      }
      const res = await fetch('/api/tables', {
        method: 'POST',
        headers: authHeaders(auth.token),
        body: JSON.stringify({ private: true, roomVoice }),
      });
      if (!res.ok) {
        throw new Error('Failed to create private table');
      }
      const data = (await res.json()) as { tableId: string; seat: number; seatToken: string };
      if (roomVoice && data.seatToken) {
        void voiceRoom.joinRoom(data.tableId, data.seatToken, data.seat ?? 0);
      }
      onNavigate(`/tables/${encodeURIComponent(data.tableId)}`);
    } catch {
      setError(lang === 'zh' ? '创建私人牌桌失败，请重试。' : 'Could not create a private table. Please try again.');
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

          {!auth ? (
            <div className="home-auth-links">
              <a
                href="/signin"
                className="gold-button home-signin-link"
                onClick={(e) => handleLink(e, '/signin')}
              >
                {t.signIn}
              </a>
              <a
                href="/signup"
                className="home-signup-link"
                onClick={(e) => handleLink(e, '/signup')}
              >
                {t.signUp}
              </a>
            </div>
          ) : (
            <div className="home-form">
              <button
                type="button"
                className="gold-button home-start-btn"
                disabled={busy}
                onClick={() => void handleStartWithBots()}
              >
                {busy ? t.starting : t.startWithBots}
              </button>
              <button
                type="button"
                className="felt-outline-button home-private-btn"
                disabled={busy}
                onClick={() => void handleCreatePrivate()}
              >
                {t.createPrivateTable}
              </button>
              <label className="room-voice-toggle">
                <input
                  type="checkbox"
                  checked={roomVoice}
                  onChange={(e) => {
                    setRoomVoice(e.target.checked);
                    if (!e.target.checked) setMicAlert(false);
                  }}
                />
                <span>{t.roomVoice}</span>
              </label>
              {micAlert ? (
                <div role="alert" className="home-error">
                  {t.micNeededAlert}
                </div>
              ) : null}
              {error ? <p className="home-error">{error}</p> : null}
            </div>
          )}
        </div>
      </section>

      {auth ? (
        <section className="invitations-section">
          <h2 className="invitations-heading">{t.invitations}</h2>
          {invitations.length === 0 ? <p className="invitations-empty">{t.noInvitations}</p> : null}
          <ul className="invitations-list" aria-label={t.invitations}>
            {invitations.map((inv) => (
              <li key={inv.tableId} className="invitation-item">
                <a
                  href={`/tables/${encodeURIComponent(inv.tableId)}`}
                  className="invitation-link"
                  onClick={(e) => handleLink(e, `/tables/${encodeURIComponent(inv.tableId)}`)}
                >
                  {inv.creatorName}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
};
