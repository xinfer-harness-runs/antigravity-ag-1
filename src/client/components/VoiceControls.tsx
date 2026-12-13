import React, { useSyncExternalStore } from 'react';
import { TEXT, type Lang } from '../i18n.js';
import { voiceRoom } from '../voiceRoom.js';

interface VoiceControlsProps {
  lang: Lang;
  compact?: boolean;
}

export const VoiceControls: React.FC<VoiceControlsProps> = ({ lang, compact = false }) => {
  const t = TEXT[lang];
  const snap = useSyncExternalStore(voiceRoom.subscribe, voiceRoom.getSnapshot);

  return (
    <div className={`voice-controls ${compact ? 'voice-controls-compact' : ''}`}>
      <button
        type="button"
        className={`voice-mute-btn ${snap.muted ? 'voice-mute-active' : ''}`}
        aria-pressed={snap.muted ? 'true' : 'false'}
        onClick={() => voiceRoom.toggleMute()}
      >
        {t.mute}
      </button>
      <label className="voice-volume-label">
        <span className="voice-volume-text">{t.roomVolume}</span>
        <input
          type="range"
          className="voice-volume-slider"
          aria-label={t.roomVolume}
          min={0}
          max={100}
          step={1}
          value={snap.volume}
          onChange={(e) => voiceRoom.setVolume(Number(e.target.value))}
        />
        <span className="voice-volume-value">{snap.volume}</span>
      </label>
    </div>
  );
};
