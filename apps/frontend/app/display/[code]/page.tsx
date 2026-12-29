'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize, Monitor } from 'lucide-react';
import { useParams } from 'next/navigation';
import { ThemeToggle } from '@/components/Theme';
import { HostPlayer, type HostPlayerHandle } from '@/components/HostPlayer';
import { usePartySocket } from '@/hooks/usePartySocket';
import { useTranslation } from '@/lib/i18n';

export default function DisplayPage() {
  const { t } = useTranslation();
  const params = useParams<{ code: string }>();
  const roomCode = params.code.toUpperCase();
  const playerRef = useRef<HostPlayerHandle>(null);
  const [displaySessionId, setDisplaySessionId] = useState<string>();
  const [token, setToken] = useState<string>();
  const [seekRequest, setSeekRequest] = useState<{ time: number } | null>(null);
  const onSeekCommand = useCallback((time: number) => setSeekRequest({ time }), []);

  useEffect(() => {
    const key = `partytube_display_session_${roomCode}`;
    const freshId = window.crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try {
      const id = sessionStorage.getItem(key) ?? freshId;
      sessionStorage.setItem(key, id);
      setDisplaySessionId(id);
    } catch {
      setDisplaySessionId(freshId);
    }
    setToken(window.location.hash.slice(1));
  }, [roomCode]);

  const {
    reaction, showTvQr, isConnected, isPlaybackOwner, keepDisplayPlayer, roomState, playbackDevice, playbackCommand, joinError, currentTrack, queue,
    settings, notifyPlayerEnded, notifyPlaybackError, sendTimeUpdate, notifyPlayerState,
  } = usePartySocket({
    roomCode: token ? roomCode : '',
    nickname: 'TV Display',
    role: 'display',
    displayToken: token,
    displaySessionId,
    onSeekCommand,
  });

  const showPlayer = roomState?.displayLeaseRequired ? keepDisplayPlayer : isPlaybackOwner;
  const checkpoint = playbackDevice?.checkpoint?.trackId === currentTrack?.id
    ? playbackDevice?.checkpoint : roomState?.playbackDevice?.checkpoint;

  useEffect(() => {
    if (!showPlayer || !navigator.wakeLock) return;
    let lock: WakeLockSentinel | undefined;
    let disposed = false;
    let requesting = false;
    async function keepScreenOn() {
      if (disposed || requesting || document.visibilityState !== 'visible' || (lock && !lock.released)) return;
      requesting = true;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (disposed) await next.release();
        else lock = next;
      } catch {
        // Screen power management is optional on this device.
      } finally {
        requesting = false;
      }
    }
    void keepScreenOn();
    document.addEventListener('visibilitychange', keepScreenOn);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', keepScreenOn);
      void lock?.release().catch(() => {});
    };
  }, [showPlayer]);

  const status = token === '' || joinError ? 'invalidTvLink' : isConnected ? 'tvStandby' : 'tvConnecting';

  return (
    <main className="mx-auto flex min-h-dvh w-full flex-col justify-center gap-3 bg-party-canvas p-3 sm:p-4">
      <header className="flex items-center gap-1 sm:gap-3">
        <div className="mr-auto flex items-center gap-2 text-sm font-semibold text-party-soft">
          <Monitor className="h-5 w-5" aria-hidden="true" />
          {t('tvScreen')} <span className="font-mono text-party-ink">{roomCode}</span>
        </div>
        <ThemeToggle />
        <button type="button" onClick={() => {
          if (showPlayer && playerRef.current) {
            playerRef.current.toggleFullscreen();
          } else if (document.fullscreenElement) {
            void document.exitFullscreen().catch(() => {});
          } else {
            void document.documentElement.requestFullscreen?.().catch(() => {});
          }
        }} className="flex min-h-11 items-center gap-2 rounded-lg bg-party-control px-3 text-sm">
          <Maximize className="h-4 w-4" aria-hidden="true" /> {t('tvFullscreen')}
        </button>
      </header>
      {showPlayer && !isConnected && <p role="status" className="text-sm text-party-soft">{t('tvConnecting')}</p>}
      {showPlayer ? (
        <HostPlayer ref={playerRef} displayMode roomCode={roomCode} currentTrack={currentTrack} karaoke={settings.karaoke}
          title={roomState?.title} reaction={reaction} showQr={showTvQr}
          hasNext={queue.length > 0 || Boolean(roomState?.autoDj)} nextSinger={queue[0]?.singer || queue[0]?.addedBy} initialPlayback={checkpoint} playbackCommand={playbackCommand}
          seekRequest={seekRequest} onEnded={notifyPlayerEnded} onError={notifyPlaybackError}
          onTimeUpdate={sendTimeUpdate} onPlaybackState={notifyPlayerState} />
      ) : (
        <div className="grid min-h-[50vh] place-items-center rounded-2xl border border-party-line bg-party-card px-5 text-center text-lg" role="status">
          {t(status)}
        </div>
      )}
    </main>
  );
}
