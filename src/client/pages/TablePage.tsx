import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  type CardCode,
  type Rank,
  type Seat,
  findHint,
  resolvePlay,
  getAllowedTributeCards,
  getAllowedReturnTributeCards,
  compareCardRank,
} from '../../rules/index.js';
import {
  TEXT,
  type Lang,
  formatCardName,
  formatCardNameWithArticle,
  formatCardsLeft,
  formatPlace,
  seatRoleName,
  seatRoleTitle,
} from '../i18n.js';
import { CardFace } from '../components/CardFace.js';
import { VoiceControls } from '../components/VoiceControls.js';
import { playWarningSound } from '../sound.js';
import { voiceRoom } from '../voiceRoom.js';

interface TableState {
  type: 'state';
  tableId: string;
  matchId: string;
  seat: Seat;
  hand: CardCode[];
  phase: 'waiting' | 'tribute' | 'returnTribute' | 'play' | 'handOver' | 'matchOver';
  pending: Seat[];
  turn: Seat | null;
  levels: [Rank, Rank];
  handLevel: Rank | null;
  trick: {
    leader: Seat;
    top: { seat: Seat; cards: CardCode[] } | null;
  };
  lastPlays: ({ cards: CardCode[] } | 'pass' | null)[];
  finished: Seat[];
  cardsLeft: [number, number, number, number];
  winner: 0 | 1 | null;
  lastFinished: Seat[] | null;
  tribute: {
    givers: Seat[];
    refused: boolean;
    exchanges: { from: Seat; to: Seat; card: CardCode; returned: CardCode | null }[];
  } | null;
  timeout: { seat: Seat; action: 'pass' | 'tribute' | 'returnTribute' | 'wait' } | null;
  turnDeadline: number | null;
  clockSeconds: number;
  roomVoice?: boolean;
}

interface TablePageProps {
  tableId: string;
  token: string;
  lang: Lang;
}

export const TablePage: React.FC<TablePageProps> = ({ tableId, token, lang }) => {
  const t = TEXT[lang];
  const voiceSnap = useSyncExternalStore(voiceRoom.subscribe, voiceRoom.getSnapshot);
  const [state, setState] = useState<TableState | null>(null);
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const [now, setNow] = useState(() => Date.now());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeTimeout, setActiveTimeout] = useState<{
    seat: Seat;
    action: 'pass' | 'tribute' | 'returnTribute' | 'wait';
    shownAt: number;
  } | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const prevHandKeyRef = useRef<string>('');
  const prevTimeoutKeyRef = useRef<string>('');
  const timeoutClearTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (state?.roomVoice) {
      void voiceRoom.joinRoom(tableId, token, state.seat);
    }
  }, [state?.roomVoice, state?.seat, tableId, token]);

  // Connect WebSocket with automatic reconnect and moved (4002) copy routing
  useEffect(() => {
    let closed = false;
    let reconnectTimer: number | null = null;
    let attempt = 0;
    let targetCopy: string | null = null;

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const copyParam = targetCopy ? `&copy=${encodeURIComponent(targetCopy)}` : '';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}${copyParam}`);
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'moved' && typeof msg.copy === 'string') {
            targetCopy = msg.copy;
            return;
          }
          if (msg.type === 'state') {
            const nextState = msg as TableState;
            const handKey = `${nextState.phase}:${nextState.hand.join(',')}`;
            if (handKey !== prevHandKeyRef.current) {
              prevHandKeyRef.current = handKey;
              setSelectedIndices(new Set());
            }
            setErrorMsg(null);
            setState(nextState);
          } else if (msg.type === 'error') {
            setErrorMsg(msg.message || msg.code);
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = (ev) => {
        if (closed) return;
        // R70: Replaced by a newer connection — do not fight it
        if (ev.code === 4001 || ev.code === 4000) return;
        if (ev.code === 4002 && targetCopy) {
          attempt = 0;
          reconnectTimer = window.setTimeout(connect, 50);
          return;
        }
        // Clear pinned copy on unexpected drop so proxy routes to a healthy copy
        targetCopy = null;
        attempt++;
        const delay = Math.min(5000, 300 * Math.pow(1.6, attempt)) + Math.random() * 300;
        reconnectTimer = window.setTimeout(connect, delay);
      };
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [tableId, token]);

  // Countdown tick
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);

  // Timeout alert and warning sound handling (R21)
  useEffect(() => {
    if (!state) return;
    if (state.timeout) {
      const key = `${state.timeout.seat}:${state.timeout.action}:${state.turnDeadline ?? ''}`;
      if (key !== prevTimeoutKeyRef.current) {
        prevTimeoutKeyRef.current = key;
        if (timeoutClearTimerRef.current !== null) {
          window.clearTimeout(timeoutClearTimerRef.current);
          timeoutClearTimerRef.current = null;
        }
        setActiveTimeout({ ...state.timeout, shownAt: Date.now() });
        if (state.timeout.seat === state.seat) {
          playWarningSound();
        }
        if (state.timeout.action !== 'wait') {
          timeoutClearTimerRef.current = window.setTimeout(() => {
            setActiveTimeout((cur) => (cur && cur.action !== 'wait' ? null : cur));
          }, 3500);
        }
      }
    } else {
      prevTimeoutKeyRef.current = '';
      setActiveTimeout((cur) => {
        if (!cur) return null;
        if (cur.action === 'wait') return null;
        const elapsed = Date.now() - cur.shownAt;
        if (elapsed >= 3500) return null;
        return cur;
      });
    }
  }, [state]);

  // Repeat warning sound every full turn while waiting for leader (R21)
  useEffect(() => {
    if (!state || !activeTimeout) return;
    if (activeTimeout.action !== 'wait' || activeTimeout.seat !== state.seat) return;
    const ms = Math.max(1000, (state.clockSeconds || 30) * 1000);
    const id = window.setInterval(() => {
      playWarningSound();
    }, ms);
    return () => window.clearInterval(id);
  }, [activeTimeout, state?.seat, state?.clockSeconds]);

  const sendMessage = (payload: unknown) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };

  const mySeat: Seat = state?.seat ?? 0;
  const relSeat = (absSeat: Seat): number => (absSeat - mySeat + 4) % 4;

  const hasPlayedInHand = useMemo(() => {
    if (!state) return false;
    if (state.phase === 'tribute' || state.phase === 'returnTribute' || state.phase === 'waiting') {
      return false;
    }
    if (state.trick.top !== null) return true;
    if (state.lastPlays.some((p) => p !== null)) return true;
    if (state.finished.length > 0) return true;
    if (state.cardsLeft.some((c) => c < 27)) return true;
    return false;
  }, [state]);

  const allowedCardSet = useMemo<Set<CardCode> | null>(() => {
    if (!state || !state.handLevel) return null;
    if (state.phase === 'tribute' && state.pending.includes(state.seat)) {
      return new Set(getAllowedTributeCards(state.hand, state.handLevel));
    }
    if (state.phase === 'returnTribute' && state.pending.includes(state.seat)) {
      return new Set(getAllowedReturnTributeCards(state.hand, state.handLevel));
    }
    return null;
  }, [state]);

  const receivedCardIndex = useMemo<number | null>(() => {
    if (!state || hasPlayedInHand || !state.tribute || state.tribute.refused) return null;
    let targetCard: CardCode | null = null;
    for (const ex of state.tribute.exchanges) {
      if (ex.to === state.seat) {
        targetCard = ex.card;
      } else if (ex.from === state.seat && ex.returned) {
        targetCard = ex.returned;
      }
    }
    if (!targetCard) return null;
    const idx = state.hand.indexOf(targetCard);
    return idx >= 0 ? idx : null;
  }, [state, hasPlayedInHand]);

  const toggleCard = (idx: number) => {
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (state && (state.phase === 'tribute' || state.phase === 'returnTribute')) {
        if (next.has(idx)) {
          next.clear();
        } else {
          next.clear();
          next.add(idx);
        }
        return next;
      }
      if (next.has(idx)) {
        next.delete(idx);
      } else {
        next.add(idx);
      }
      return next;
    });
  };

  const handlePlay = () => {
    if (!state) return;
    const cards = Array.from(selectedIndices)
      .sort((a, b) => a - b)
      .map((idx) => state.hand[idx])
      .filter((c): c is CardCode => Boolean(c));

    if (state.phase === 'tribute') {
      if (cards.length === 1) {
        sendMessage({ type: 'tribute', card: cards[0] });
      }
      return;
    }
    if (state.phase === 'returnTribute') {
      if (cards.length === 1) {
        sendMessage({ type: 'returnTribute', card: cards[0] });
      }
      return;
    }
    if (state.phase === 'play' && cards.length > 0) {
      sendMessage({ type: 'play', cards });
    }
  };

  const handlePass = () => {
    if (!state || state.phase !== 'play') return;
    sendMessage({ type: 'pass' });
  };

  const handleHint = () => {
    if (!state || !state.handLevel) return;
    if (state.phase === 'tribute' && state.pending.includes(state.seat)) {
      const allowed = getAllowedTributeCards(state.hand, state.handLevel);
      const idx = state.hand.indexOf(allowed[0]);
      if (idx >= 0) setSelectedIndices(new Set([idx]));
      return;
    }
    if (state.phase === 'returnTribute' && state.pending.includes(state.seat)) {
      const allowed = getAllowedReturnTributeCards(state.hand, state.handLevel);
      const sorted = [...allowed].sort((a, b) => compareCardRank(a, b, state.handLevel!));
      const idx = state.hand.indexOf(sorted[0]);
      if (idx >= 0) setSelectedIndices(new Set([idx]));
      return;
    }
    if (state.phase === 'play' && state.turn === state.seat) {
      const topReading = state.trick.top ? resolvePlay(state.trick.top.cards, state.handLevel) : null;
      const hintCards = findHint(state.hand, state.handLevel, topReading);
      if (!hintCards) {
        setSelectedIndices(new Set());
        return;
      }
      const next = new Set<number>();
      for (const code of hintCards) {
        for (let i = 0; i < state.hand.length; i++) {
          if (state.hand[i] === code && !next.has(i)) {
            next.add(i);
            break;
          }
        }
      }
      setSelectedIndices(next);
    }
  };

  const isMyPlayTurn = state?.phase === 'play' && state.turn === state.seat;
  const isMyTributeTurn =
    (state?.phase === 'tribute' || state?.phase === 'returnTribute') &&
    state.pending.includes(state.seat);
  const canPlay =
    (isMyPlayTurn && selectedIndices.size > 0) || (isMyTributeTurn && selectedIndices.size === 1);
  const canPass = Boolean(isMyPlayTurn && state?.trick.top !== null);
  const canHint = Boolean(isMyPlayTurn || isMyTributeTurn);

  const turnText = useMemo(() => {
    if (!state) return t.waiting;
    if (state.phase === 'handOver') return t.handOver;
    if (state.phase === 'matchOver') return t.matchOver;
    if (state.phase === 'waiting') return t.waiting;
    if (state.phase === 'tribute') return t.tributePhase;
    if (state.phase === 'returnTribute') return t.returnTributePhase;
    if (state.turn === state.seat) return t.yourTurn;
    if (state.turn !== null) {
      const who = seatRoleTitle(relSeat(state.turn), lang);
      return lang === 'zh' ? `轮到${who}` : `${who}'s turn`;
    }
    return t.waiting;
  }, [state, lang, t]);

  const levelsText = useMemo(() => {
    if (!state) return t.levelsText('2', '2');
    const myTeam = state.seat % 2;
    const otherTeam = 1 - myTeam;
    return t.levelsText(state.levels[myTeam], state.levels[otherTeam]);
  }, [state, t]);

  const timeLeftText = useMemo(() => {
    if (!state || state.turnDeadline === null) return '';
    if (state.phase !== 'play' && state.phase !== 'tribute' && state.phase !== 'returnTribute') {
      return '';
    }
    const secs = Math.max(0, Math.ceil((state.turnDeadline - now) / 1000));
    return String(secs);
  }, [state, now]);

  const timeoutAlertText = useMemo(() => {
    if (!activeTimeout || !state) return null;
    const rel = relSeat(activeTimeout.seat);
    const who = seatRoleName(rel, lang);
    if (activeTimeout.action === 'wait') {
      return rel === 0 ? t.timeUpWaitYou : t.timeUpWaitOther(who);
    }
    if (activeTimeout.action === 'pass') return t.timeUpPass(who);
    if (activeTimeout.action === 'tribute') return t.timeUpTribute(who);
    return t.timeUpReturn(who);
  }, [activeTimeout, state, lang, t]);

  const tributeStatusText = useMemo(() => {
    if (!state || !state.tribute) return null;
    if (state.tribute.refused) return t.tributeRefused;

    const parts: string[] = [];
    for (const ex of state.tribute.exchanges) {
      const fromName = seatRoleTitle(relSeat(ex.from), lang);
      const toName = seatRoleName(relSeat(ex.to), lang);
      const cardName = formatCardNameWithArticle(ex.card, lang);
      if (lang === 'zh') {
        parts.push(`${fromName}向${toName}进贡了${cardName}。`);
      } else {
        parts.push(`${fromName} gave ${toName} ${cardName}.`);
      }
      if (ex.returned) {
        const retFrom = seatRoleTitle(relSeat(ex.to), lang);
        const retCard = formatCardNameWithArticle(ex.returned, lang);
        if (lang === 'zh') {
          parts.push(`${retFrom}还贡了${retCard}。`);
        } else {
          parts.push(`${retFrom} returned ${retCard}.`);
        }
      }
    }

    if (state.phase === 'tribute' && state.pending.includes(state.seat)) {
      parts.push(t.giveHighestCard);
    } else if (state.phase === 'returnTribute' && state.pending.includes(state.seat)) {
      parts.push(t.returnCardPrompt);
    } else if (parts.length === 0) {
      const giverNames = state.tribute.givers.map((g) => seatRoleTitle(relSeat(g), lang)).join(', ');
      parts.push(lang === 'zh' ? `等待${giverNames}进贡。` : `Waiting for tribute from ${giverNames}.`);
    }

    return parts.join(' ');
  }, [state, lang, t]);

  const renderSeatRegion = (rel: 0 | 1 | 2 | 3, gridClass: string) => {
    const absSeat = ((mySeat + rel) % 4) as Seat;
    const roleLabel = seatRoleName(rel, lang);
    const titleLabel = seatRoleTitle(rel, lang);
    const cardsCount = state ? state.cardsLeft[absSeat] : 27;
    const isActiveTurn =
      state != null &&
      ((state.phase === 'play' && state.turn === absSeat) ||
        ((state.phase === 'tribute' || state.phase === 'returnTribute') && state.pending.includes(absSeat)));

    // Place badge (R22): from when seat finishes until first play of next hand
    let placeIdx = -1;
    if (state) {
      if (state.finished.includes(absSeat)) {
        placeIdx = state.finished.indexOf(absSeat);
      } else if (!hasPlayedInHand && state.lastFinished && state.lastFinished.includes(absSeat)) {
        placeIdx = state.lastFinished.indexOf(absSeat);
      }
    }

    // Cards to show in seat's play area: tribute/return cards before first play, or lastPlays during play
    let displayCards: CardCode[] | null = null;
    let isPass = false;
    if (state) {
      if (!hasPlayedInHand && state.tribute && !state.tribute.refused) {
        const cards: CardCode[] = [];
        for (const ex of state.tribute.exchanges) {
          if (ex.from === absSeat) cards.push(ex.card);
          if (ex.to === absSeat && ex.returned) cards.push(ex.returned);
        }
        if (cards.length > 0) displayCards = cards;
      } else {
        const lp = state.lastPlays[absSeat];
        if (lp === 'pass') isPass = true;
        else if (lp && lp.cards.length > 0) displayCards = lp.cards;
      }
    }

    return (
      <section
        role="region"
        aria-label={roleLabel}
        className={`seat-region ${gridClass} ${isActiveTurn ? 'seat-active' : ''}`}
      >
        <div className="seat-header">
          <span className="seat-title">{titleLabel}</span>
          {placeIdx >= 0 ? <span className="seat-place">{formatPlace(placeIdx, lang)}</span> : null}
          <span className="seat-count">{formatCardsLeft(cardsCount, lang)}</span>
        </div>
        <div className="seat-play-area">
          {isPass ? (
            <span className="seat-pass-badge">{t.passAction}</span>
          ) : displayCards ? (
            <div className="played-cards-grid">
              {displayCards.map((c, i) => (
                <CardFace key={`${c}-${i}`} code={c} handLevel={state?.handLevel} compact lang={lang} />
              ))}
            </div>
          ) : null}
        </div>
      </section>
    );
  };

  const showRoomVoice = Boolean(state?.roomVoice) || voiceSnap.tableId === tableId;

  return (
    <main className="table-main">
      <div className="table-status-bar">
        <div className="status-row-top">
          <div role="status" aria-label={t.turnStatusLabel} className="status-pill status-turn">
            {turnText}
          </div>
          <div role="status" aria-label={t.levelsStatusLabel} className="status-pill status-levels">
            {levelsText}
          </div>
          <div role="timer" aria-label={t.timeLeftLabel} className="status-pill status-timer">
            {timeLeftText}
          </div>
          {showRoomVoice ? <VoiceControls lang={lang} compact /> : null}
        </div>
        <div className="status-row-secondary">
          {tributeStatusText ? (
            <div role="status" aria-label={t.tributeStatusLabel} className="tribute-status">
              {tributeStatusText}
            </div>
          ) : null}
          {timeoutAlertText ? (
            <div role="alert" className="timeout-alert">
              {timeoutAlertText}
            </div>
          ) : null}
          {errorMsg && !timeoutAlertText ? <div className="table-error">{errorMsg}</div> : null}
        </div>
      </div>

      <div className="table-arena">
        {renderSeatRegion(2, 'seat-partner')}
        {renderSeatRegion(3, 'seat-prev')}
        {renderSeatRegion(1, 'seat-next')}
        {renderSeatRegion(0, 'seat-you')}
      </div>

      <div className="action-row">
        <button type="button" className="gold-button action-btn" onClick={handlePlay} disabled={!canPlay}>
          {t.play}
        </button>
        <button type="button" className="secondary-button action-btn" onClick={handlePass} disabled={!canPass}>
          {t.pass}
        </button>
        <button type="button" className="secondary-button action-btn" onClick={handleHint} disabled={!canHint}>
          {t.hint}
        </button>
      </div>

      <section role="region" aria-label={t.yourHand} className="hand-region">
        <div className="hand-cards">
          {(state?.hand ?? []).map((code, idx) => {
            const selected = selectedIndices.has(idx);
            const disabled = allowedCardSet !== null && !allowedCardSet.has(code);
            const isReceived = receivedCardIndex === idx;
            return (
              <button
                key={`${code}-${idx}`}
                type="button"
                className={`hand-card-btn ${selected ? 'hand-card-selected' : ''} ${isReceived ? 'hand-card-received' : ''}`}
                aria-label={formatCardName(code, lang)}
                aria-pressed={selected ? 'true' : 'false'}
                disabled={disabled}
                onClick={() => toggleCard(idx)}
              >
                <CardFace code={code} handLevel={state?.handLevel} lang={lang} />
              </button>
            );
          })}
        </div>
      </section>
    </main>
  );
};
