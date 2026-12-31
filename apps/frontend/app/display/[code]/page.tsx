'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize, Monitor, Tv } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { ThemeToggle } from '@/components/Theme';
import { HostPlayer, type HostPlayerHandle } from '@/components/HostPlayer';
import { usePartySocket } from '@/hooks/usePartySocket';
import { useTranslation } from '@/lib/i18n';

declare global {
  interface Window {
    __partytubeRemote?: {
      togglePlayPause: () => void;
      play: () => void;
      pause: () => void;
      skipTrack: () => void;
      toggleQr: () => void;
      toggleQueue: () => void;
      toggleHideVideo: () => void;
      toggleFullscreen: () => void;
      openPairing: () => void;
    };
  }
}

export default function DisplayPage() {
  const { t } = useTranslation();
  const params = useParams<{ code: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const roomCode = params.code.toUpperCase();
  const playerRef = useRef<HostPlayerHandle>(null);
  const [displaySessionId, setDisplaySessionId] = useState<string>();
  const [token, setToken] = useState<string>();
  const [tvKiosk, setTvKiosk] = useState(false);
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
    const isAndroidTv = Boolean((window as Window & { PartyTubeAndroid?: { isAndroidTv?: () => boolean } }).PartyTubeAndroid?.isAndroidTv?.());
    setTvKiosk(searchParams.get('tv') === '1' || isAndroidTv);
  }, [roomCode, searchParams]);

  const {
    reaction, showTvQr, showTvQueue, testApplauseId, isConnected, isPlaybackOwner, keepDisplayPlayer, roomState, playbackDevice, playbackCommand, joinError, currentTrack, queue,
    isPlaying, currentTime,
    settings, showQrOnTv, toggleTvQueue, toggleHideVideoFromTv, skipTrack, notifyPlayerEnded, notifyPlaybackError, sendTimeUpdate, notifyPlayerState,
  } = usePartySocket({
    roomCode: token ? roomCode : '',
    nickname: 'TV Display',
    role: 'display',
    displayToken: token,
    displaySessionId,
    onSeekCommand,
  });

  const isPrimaryDisplay = isPlaybackOwner || (roomState?.displayLeaseRequired ? keepDisplayPlayer : false);
  const isMirrorDisplay = !isPrimaryDisplay && isConnected && !joinError && playbackDevice?.role === 'display' && Boolean(playbackDevice.socketId);
  const showPlayer = isPrimaryDisplay || isMirrorDisplay;
  const noop = useCallback(() => {}, []);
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

  // Expose hardware remote hooks for the Android TV WebView app and TV browser media keys.
  useEffect(() => {
    const openPairing = () => router.replace('/tv');
    window.__partytubeRemote = {
      togglePlayPause: () => playerRef.current?.togglePlayPause(),
      play: () => playerRef.current?.play(),
      pause: () => playerRef.current?.pause(),
      skipTrack: () => skipTrack(),
      toggleQr: () => showQrOnTv(),
      toggleQueue: () => toggleTvQueue(),
      toggleHideVideo: () => toggleHideVideoFromTv(),
      toggleFullscreen: () => playerRef.current?.toggleFullscreen(),
      openPairing,
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const inControl = target && ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(target.tagName);
      if (event.key === 'MediaPlayPause') {
        event.preventDefault();
        playerRef.current?.togglePlayPause();
      } else if (event.key === 'MediaPlay') {
        event.preventDefault();
        playerRef.current?.play();
      } else if (event.key === 'MediaPause') {
        event.preventDefault();
        playerRef.current?.pause();
      } else if (event.key === 'MediaTrackNext') {
        event.preventDefault();
        skipTrack();
      } else if (!inControl && (event.key === ' ' || event.key === 'k' || event.key === 'K')) {
        event.preventDefault();
        playerRef.current?.togglePlayPause();
      } else if (!inControl && (event.key === 'q' || event.key === 'Q')) {
        event.preventDefault();
        toggleTvQueue();
      } else if (!inControl && (event.key === 'v' || event.key === 'V')) {
        event.preventDefault();
        toggleHideVideoFromTv();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      delete window.__partytubeRemote;
    };
  }, [router, skipTrack, showQrOnTv, toggleTvQueue, toggleHideVideoFromTv]);

  const status = token === '' || joinError ? 'invalidTvLink' : isConnected ? 'tvStandby' : 'tvConnecting';
  const hideChrome = tvKiosk && showPlayer;

  return (
    <main className={`mx-auto flex min-h-dvh w-full flex-col justify-center bg-party-canvas ${hideChrome ? 'p-0 gap-0' : 'gap-3 p-3 sm:p-4'}`}>
      {!hideChrome && (
        <header className="flex items-center gap-1 sm:gap-3">
          <div className="mr-auto flex items-center gap-2 text-sm font-semibold text-party-soft">
            <Monitor className="h-5 w-5" aria-hidden="true" />
            {t('tvScreen')} <span className="font-mono text-party-ink">{roomCode}</span>
            {isMirrorDisplay && (
              <span className="rounded-full bg-party-selected px-2 py-0.5 text-xs text-party-accent">
                {t('tvMirrorBadge')}
              </span>
            )}
          </div>
          {tvKiosk && (
            <Link href="/tv" className="secondary">
              <Tv className="h-4 w-4" aria-hidden="true" /> {t('tvBackToPairing')}
            </Link>
          )}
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
      )}
      {showPlayer && !isConnected && (
        <p role="status" className={`text-sm text-party-soft ${hideChrome ? 'px-4 py-1.5 text-center bg-party-selected text-party-bright' : ''}`}>
          {t('tvConnecting')}
        </p>
      )}
      {showPlayer ? (
        <HostPlayer ref={playerRef} displayMode kioskMode={tvKiosk} roomCode={roomCode} currentTrack={currentTrack} karaoke={settings.karaoke}
          hideVideo={settings.hideVideo} skipIntro={settings.skipIntro} endApplause={settings.endApplause} testApplauseId={testApplauseId}
          mirrorMode={isMirrorDisplay} syncTime={isMirrorDisplay ? currentTime : undefined} syncPlaying={isMirrorDisplay ? isPlaying : undefined}
          title={roomState?.title} reaction={reaction} showQr={showTvQr}
          hasNext={queue.length > 0 || Boolean(roomState?.autoDj)} nextTrack={queue[0] ?? null} upcomingQueue={queue} showQueueOverlay={showTvQueue} nextSinger={queue[0]?.singer || queue[0]?.addedBy}
          initialPlayback={checkpoint ?? (isMirrorDisplay && currentTrack ? { trackId: currentTrack.id, currentTime, isPlaying } : undefined)}
          playbackCommand={playbackCommand}
          seekRequest={seekRequest}
          onEnded={isPrimaryDisplay ? notifyPlayerEnded : noop}
          onError={isPrimaryDisplay ? notifyPlaybackError : noop}
          onTimeUpdate={isPrimaryDisplay ? sendTimeUpdate : undefined}
          onPlaybackState={isPrimaryDisplay ? notifyPlayerState : undefined} />
      ) : (
        <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4 rounded-2xl border border-party-line bg-party-card px-5 text-center text-lg" role="status">
          <p>{t(status)}</p>
          {tvKiosk && (
            <Link href="/tv" className="primary">
              <Tv className="h-4 w-4" aria-hidden="true" /> {t('tvBackToPairing')}
            </Link>
          )}
        </div>
      )}
    </main>
  );
}
