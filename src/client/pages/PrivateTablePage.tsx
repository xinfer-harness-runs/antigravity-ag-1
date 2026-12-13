import React, { useCallback, useEffect, useState } from 'react';
import { TEXT, type Lang } from '../i18n.js';
import { authHeaders, type AuthUser, type PublicAuthConfig } from '../auth.js';
import { TurnstileWidget } from '../components/TurnstileWidget.js';
import { VoiceControls } from '../components/VoiceControls.js';
import { voiceRoom } from '../voiceRoom.js';

interface SeatSummary {
  seat: number;
  kind: 'open' | 'user' | 'bot' | 'model' | 'empty';
  userId: string | null;
  displayName: string;
}

interface TableLobbyData {
  tableId: string;
  matchId: string;
  isPrivate: boolean;
  roomVoice: boolean;
  creatorId: string | null;
  started: boolean;
  seats: SeatSummary[];
  mySeat: number | null;
  mySeatToken: string | null;
}

interface PrivateTablePageProps {
  tableId: string;
  lang: Lang;
  auth: AuthUser | null;
  config: PublicAuthConfig;
  onNavigate: (path: string) => void;
}

export const PrivateTablePage: React.FC<PrivateTablePageProps> = ({
  tableId,
  lang,
  auth,
  config,
  onNavigate,
}) => {
  const t = TEXT[lang];
  const [table, setTable] = useState<TableLobbyData | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [resetSig, setResetSig] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [micAlert, setMicAlert] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fetchTable = useCallback(async () => {
    if (!auth) return;
    try {
      const res = await fetch(`/api/tables/${encodeURIComponent(tableId)}`, {
        headers: authHeaders(auth.token),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(typeof data.error === 'string' ? data.error : 'Could not load table');
        return;
      }
      const data = (await res.json()) as TableLobbyData;
      setTable(data);
      if (data.started && data.mySeatToken) {
        onNavigate(`/play/${encodeURIComponent(data.tableId)}?token=${encodeURIComponent(data.mySeatToken)}`);
      }
    } catch {
      // ignore transient polling error
    }
  }, [auth, tableId, onNavigate]);

  useEffect(() => {
    if (!auth) return;
    void fetchTable();
    const id = window.setInterval(() => {
      void fetchTable();
    }, 1500);
    return () => window.clearInterval(id);
  }, [auth, fetchTable]);

  useEffect(() => {
    if (table?.roomVoice && table.mySeat !== null && table.mySeatToken) {
      void voiceRoom.joinRoom(table.tableId, table.mySeatToken, table.mySeat);
    }
  }, [table?.roomVoice, table?.tableId, table?.mySeat, table?.mySeatToken]);

  if (!auth) {
    return (
      <main className="sheet-main">
        <section className="sheet-card">
          <h1 className="sheet-heading">{t.privateTable}</h1>
          <p className="sheet-muted">{t.signInToViewTable}</p>
          <div className="sheet-links">
            <a
              href="/signin"
              className="sheet-link"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/signin');
              }}
            >
              {t.signIn}
            </a>
          </div>
        </section>
      </main>
    );
  }

  const isCreator = table?.creatorId === auth.userId;
  const isSeated = table?.mySeat !== null && table?.mySeat !== undefined;
  const lowestEmptySeat = table?.seats.find((s) => s.kind === 'empty')?.seat ?? null;
  const allFilled = table ? table.seats.every((s) => s.kind !== 'empty') : false;
  const needInviteTurnstile = Boolean(config.emailEnabled && config.turnstileSiteKey);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !inviteEmail.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const body: Record<string, unknown> = { email: inviteEmail.trim() };
      if (needInviteTurnstile) {
        body.turnstileToken = turnstileToken ?? '';
      }
      const res = await fetch(`/api/tables/${encodeURIComponent(tableId)}/invite`, {
        method: 'POST',
        headers: authHeaders(auth.token),
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(typeof data.error === 'string' ? data.error : 'Invite failed');
      } else {
        setInviteEmail('');
        setNotice(t.inviteSent);
      }
      if (needInviteTurnstile) {
        setResetSig((n) => n + 1);
      }
    } catch {
      setError('Network error');
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMicAlert(false);
    try {
      if (table?.roomVoice) {
        const ok = await voiceRoom.acquireMicrophone();
        if (!ok) {
          setMicAlert(true);
          setBusy(false);
          return;
        }
      }
      const res = await fetch(`/api/tables/${encodeURIComponent(tableId)}/join`, {
        method: 'POST',
        headers: authHeaders(auth.token),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(typeof data.error === 'string' ? data.error : 'Could not join table');
      } else {
        const data = (await res.json()) as { seat: number; seatToken: string };
        if (table?.roomVoice && data.seatToken) {
          void voiceRoom.joinRoom(tableId, data.seatToken, data.seat);
        }
        await fetchTable();
      }
    } catch {
      setError('Network error');
    } finally {
      setBusy(false);
    }
  };

  const handleFillSeat = async (kind: 'bot' | 'model') => {
    if (busy || lowestEmptySeat === null) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/tables/${encodeURIComponent(tableId)}/seats/${lowestEmptySeat}/ai`, {
        method: 'POST',
        headers: authHeaders(auth.token),
        body: JSON.stringify({ kind }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(typeof data.error === 'string' ? data.error : 'Could not fill seat');
      } else {
        await fetchTable();
      }
    } catch {
      setError('Network error');
    } finally {
      setBusy(false);
    }
  };

  const handleStartMatch = async () => {
    if (busy || !allFilled) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/tables/${encodeURIComponent(tableId)}/start`, {
        method: 'POST',
        headers: authHeaders(auth.token),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(typeof data.error === 'string' ? data.error : 'Could not start match');
        setBusy(false);
        return;
      }
      await fetchTable();
    } catch {
      setError('Network error');
      setBusy(false);
    }
  };

  const formatOccupant = (s: SeatSummary): string => {
    if (s.kind === 'empty') return t.empty;
    if (s.kind === 'bot') return t.bot;
    if (s.kind === 'model') return t.aiPlayer;
    return s.displayName || t.empty;
  };

  return (
    <main className="sheet-main">
      <section className="sheet-card">
        <h1 className="sheet-heading">{t.privateTable}</h1>

        {table ? (
          <>
            <ul className="seats-grid" aria-label={t.seats}>
              {table.seats.map((s) => (
                <li key={s.seat} className="seat-box">
                  <span className="seat-box-num">{t.seatLabel(s.seat + 1)}</span>
                  <strong className="seat-box-occupant">{formatOccupant(s)}</strong>
                </li>
              ))}
            </ul>

            {table.roomVoice && isSeated ? <VoiceControls lang={lang} /> : null}

            {isCreator ? (
              <div className="private-creator-controls">
                <form className="sheet-form" onSubmit={handleInvite}>
                  <label htmlFor="invite-email-input" className="sheet-label">
                    {t.inviteByEmail}
                  </label>
                  <input
                    id="invite-email-input"
                    type="email"
                    className="sheet-input"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    required
                  />
                  {needInviteTurnstile ? (
                    <TurnstileWidget
                      siteKey={config.turnstileSiteKey}
                      resetSignal={resetSig}
                      onToken={setTurnstileToken}
                    />
                  ) : null}
                  <button type="submit" className="light-button sheet-submit-btn" disabled={busy}>
                    {t.invite}
                  </button>
                </form>

                <div className="fill-seat-row">
                  <button
                    type="button"
                    className="light-button"
                    disabled={busy || lowestEmptySeat === null}
                    onClick={() => void handleFillSeat('bot')}
                  >
                    {t.addBot}
                  </button>
                  <button
                    type="button"
                    className="light-button"
                    disabled={busy || lowestEmptySeat === null}
                    onClick={() => void handleFillSeat('model')}
                  >
                    {t.addAiPlayer}
                  </button>
                </div>

                <div className="start-match-row">
                  <button
                    type="button"
                    className="gold-button start-match-btn"
                    disabled={busy || !allFilled}
                    onClick={() => void handleStartMatch()}
                  >
                    {t.startMatch}
                  </button>
                </div>
              </div>
            ) : !isSeated ? (
              <div className="private-join-row">
                <button
                  type="button"
                  className="gold-button sheet-submit-btn"
                  disabled={busy}
                  onClick={() => void handleJoin()}
                >
                  {t.join}
                </button>
              </div>
            ) : null}
          </>
        ) : null}

        {micAlert ? (
          <div role="alert" className="sheet-error">
            {t.micNeededAlert}
          </div>
        ) : null}
        {notice ? <p className="sheet-notice">{notice}</p> : null}
        {error ? <p className="sheet-error">{error}</p> : null}
      </section>
    </main>
  );
};
