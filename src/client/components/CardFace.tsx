import React from 'react';
import { parseCard, type CardCode, type Rank } from '../../rules/cards.js';
import { formatCardName, formatSuitSymbol, type Lang } from '../i18n.js';

interface CardFaceProps {
  code: CardCode;
  handLevel?: Rank | null;
  compact?: boolean;
  lang?: Lang;
}

export const CardFace: React.FC<CardFaceProps> = ({ code, handLevel, compact, lang = 'en' }) => {
  if (code === 'SJ' || code === 'BJ') {
    const isBig = code === 'BJ';
    return (
      <span
        className={`card-face ${compact ? 'card-face-compact' : ''} ${isBig ? 'joker-big' : 'joker-small'}`}
        aria-label={compact ? formatCardName(code, lang) : undefined}
      >
        <span className="joker-star">★</span>
        <span className="joker-text">JOKER</span>
      </span>
    );
  }

  const { rank, suit } = parseCard(code);
  const isRed = suit === 'H' || suit === 'D';
  const isWild = handLevel != null && rank === handLevel && suit === 'H';
  const symbol = formatSuitSymbol(suit);

  return (
    <span
      className={`card-face ${compact ? 'card-face-compact' : ''} ${isRed ? 'card-red' : 'card-black'} ${isWild ? 'card-wild' : ''}`}
      aria-label={compact ? formatCardName(code, lang) : undefined}
    >
      <span className="card-rank">{rank}</span>
      <span className="card-suit">{symbol}</span>
    </span>
  );
};
