'use client';

import { useRef, useState } from 'react';
import { Monitor, Pause, Play, SkipForward } from 'lucide-react';
import type { PlaybackDevice, QueueItem } from '@partytube/shared-types';
import { useTranslation } from '@/lib/i18n';
import { formatDuration } from '@/lib/utils';

interface Props {
  device: PlaybackDevice | null | undefined;
  track: QueueItem | null;
  connected: boolean;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  onPlayPause: () => void;
  onSeek: (time: number) => void;
  onSkip: () => void;
}

export function TvController({ device, track, connected, isPlaying, currentTime, duration, onPlayPause, onSeek, onSkip }: Props) {
  const { t } = useTranslation();
  const [previewTime, setPreviewTime] = useState<number>();
  const pendingSeek = useRef<number | null>(null);
  const available = connected && Boolean(device?.socketId && track);
  const status = !connected ? 'tvConnecting'
    : device?.role === 'display' ? (device.socketId ? 'tvConnected' : 'tvReconnecting')
    : 'otherPlayerConnected';
  const commitSeek = () => {
    if (pendingSeek.current !== null) onSeek(pendingSeek.current);
    pendingSeek.current = null;
    setPreviewTime(undefined);
  };

  return (
    <section className="space-y-4 rounded-2xl border border-party-glowBorder bg-party-card p-4 sm:p-5" aria-label={t('remotePlayback')}>
      <div className="flex items-center gap-2 text-sm text-party-neonCyan" role="status">
        <Monitor className="h-4 w-4" aria-hidden="true" />
        {t(status)}
      </div>
      <h2 className="break-words text-lg font-semibold">{track?.title ?? t('waitingTitle')}</h2>
      {track && (
        <div className="space-y-3">
          <div className="flex items-center gap-3 text-xs tabular-nums text-gray-300">
            <span>{formatDuration(previewTime ?? currentTime)}</span>
            <input type="range" min={0} max={duration || 1} step={1}
              aria-label={t('playbackPosition')} disabled={!available || duration <= 0}
              value={Math.min(previewTime ?? currentTime, duration || 1)}
              onChange={(event) => {
                const time = Number(event.target.value);
                pendingSeek.current = time;
                setPreviewTime(time);
              }}
              onPointerUp={commitSeek} onKeyUp={commitSeek} onBlur={commitSeek}
              onPointerCancel={() => {
                pendingSeek.current = null;
                setPreviewTime(undefined);
              }}
              className="min-h-11 min-w-0 flex-1 accent-party-neonPurple" />
            <span>{formatDuration(duration)}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!available} onClick={onPlayPause}
              className="flex min-h-11 items-center gap-2 rounded-lg bg-party-neonPurple px-4 text-sm font-semibold disabled:opacity-50">
              {isPlaying ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
              {t(isPlaying ? 'pausePlayback' : 'playPlayback')}
            </button>
            <button type="button" disabled={!available} onClick={onSkip}
              className="flex min-h-11 items-center gap-2 rounded-lg bg-party-cardHover px-4 text-sm disabled:opacity-50">
              <SkipForward className="h-4 w-4" aria-hidden="true" /> {t('skipPlayback')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
