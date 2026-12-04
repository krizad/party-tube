'use client';

import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState, useCallback } from 'react';
import type { PlaybackCheckpoint, PlaybackCommand, QueueItem } from '@partytube/shared-types';
import { SkipForward, Music } from 'lucide-react';
import { KaraokeLyrics } from './KaraokeLyrics';
import { AudioVisualizer } from './AudioVisualizer';
import { formatDuration } from '@/lib/utils';
import { toast } from 'sonner';
import { useTranslation } from '@/lib/i18n';

declare global {
  interface Window {
    YT: any;
    onYouTubeIframeAPIReady: () => void;
  }
}

export interface HostPlayerHandle {
  toggleFullscreen: () => void;
}

interface HostPlayerProps {
  currentTrack: QueueItem | null;
  nextSinger?: string | null;
  karaoke?: boolean;
  onEnded: () => void;
  onSkip?: () => void;
  displayMode?: boolean;
  initialPlayback?: PlaybackCheckpoint;
  playbackCommand?: PlaybackCommand | null;
  onError?: (trackTitle?: string) => void;
  onTimeUpdate?: (currentTime: number, duration: number, persistPosition?: boolean, isPlaying?: boolean) => void;
  onPlaybackState?: (state: 'playing' | 'paused', time: number) => void;
  seekRequest?: { time: number } | null;
  roomCode: string;
}

export const HostPlayer = forwardRef<HostPlayerHandle, HostPlayerProps>(({
  currentTrack,
  nextSinger,
  karaoke,
  onEnded,
  onSkip,
  displayMode = false,
  initialPlayback,
  playbackCommand,
  onError,
  onTimeUpdate,
  onPlaybackState,
  seekRequest,
  roomCode,
}, ref) => {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const initialCheckpoint = useRef(initialPlayback);
  const playerMount = useRef<HTMLDivElement>(null);
  const playerRef = useRef<any>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [resumeAt, setResumeAt] = useState<number | null>(null);
  const [isApiReady, setIsApiReady] = useState(false);
  const [isPlayerReady, setIsPlayerReady] = useState(false);
  const loadedTrackId = useRef<string | null>(null);
  const playback = useRef({ currentTrack, onEnded, onSkip, onError, onPlaybackState, onTimeUpdate, isPlaying, t });
  const trackId = currentTrack?.id;
  const videoId = currentTrack?.videoId;
  const trackDuration = currentTrack?.durationSeconds ?? 0;
  const readPlayerTime = useCallback(() => playerRef.current?.getCurrentTime?.(), []);

  useEffect(() => {
    initialCheckpoint.current = initialPlayback;
  }, [initialPlayback]);

  useEffect(() => {
    playback.current = { currentTrack, onEnded, onSkip, onError, onPlaybackState, onTimeUpdate, isPlaying, t };
  }, [currentTrack, onEnded, onSkip, onError, onPlaybackState, onTimeUpdate, isPlaying, t]);

  const checkpointKey = `partytube_playback_${roomCode}`;
  const savePosition = useCallback((id: string | null, time: number) => {
    if (!id || !Number.isFinite(time) || time < 0) return;
    try {
      localStorage.setItem(checkpointKey, JSON.stringify({ id, time }));
    } catch {
      // Playback remains available when browser storage is unavailable.
    }
  }, [checkpointKey]);

  // Playback timeline states
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);

  // Controls visibility & auto-hide (after 3s of mouse inactivity)
  const [showControls, setShowControls] = useState(true);
  const controlsTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const resetControlsTimer = useCallback(() => {
    setShowControls(true);
    if (controlsTimeoutRef.current) {
      clearTimeout(controlsTimeoutRef.current);
    }
    if (isPlaying) {
      controlsTimeoutRef.current = setTimeout(() => {
        setShowControls(false);
      }, 3000);
    }
  }, [isPlaying]);

  useEffect(() => {
    if (trackId) {
      resetControlsTimer();
    }
  }, [trackId, resetControlsTimer]);

  useEffect(() => {
    if (!isPlaying) {
      setShowControls(true);
      if (controlsTimeoutRef.current) {
        clearTimeout(controlsTimeoutRef.current);
      }
    } else {
      resetControlsTimer();
    }
    return () => {
      if (controlsTimeoutRef.current) {
        clearTimeout(controlsTimeoutRef.current);
      }
    };
  }, [isPlaying, resetControlsTimer]);

  // YouTube IFrame API Script loader
  useEffect(() => {
    if (typeof window === 'undefined') return;

    if (window.YT && window.YT.Player) {
      setIsApiReady(true);
      return;
    }

    const handleReady = () => {
      setIsApiReady(true);
    };
    window.onYouTubeIframeAPIReady = handleReady;

    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      document.head.append(tag);
    }

    return () => {
      if (window.onYouTubeIframeAPIReady === handleReady) {
        delete (window as Partial<Window>).onYouTubeIframeAPIReady;
      }
    };
  }, []);

  useEffect(() => () => {
    const player = playerRef.current;
    playerRef.current = null;
    loadedTrackId.current = null;
    player?.destroy?.();
  }, []);

  // Periodic time polling while playing
  useEffect(() => {
    if (!isPlaying) return;

    const interval = setInterval(() => {
      if (playerRef.current && playerRef.current.getCurrentTime) {
        const cur = Math.floor(playerRef.current.getCurrentTime() || 0);
        const dur = Math.floor(playerRef.current.getDuration() || trackDuration);
        setCurrentTime(cur);
        savePosition(loadedTrackId.current, cur);
        setDuration(dur);
        if (onTimeUpdate) {
          onTimeUpdate(cur, dur, false, true);
        }
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [isPlaying, trackDuration, onTimeUpdate, savePosition]);

  // YouTube Player Initialization
  useEffect(() => {
    if (!isApiReady) return;

    if (!trackId || !videoId) {
      if (isPlayerReady && loadedTrackId.current !== null) {
        playerRef.current.stopVideo?.();
        loadedTrackId.current = null;
      }
      setIsPlaying(false);
      setResumeAt(null);
      setCurrentTime(0);
      setDuration(0);
      return;
    }

    if (!playerRef.current) {
      if (!playerMount.current) return;
      playerRef.current = new window.YT.Player(playerMount.current, {
        height: '100%',
        width: '100%',
        videoId,
        playerVars: {
          autoplay: 0,
          controls: 1,
          fs: 1,
          playsinline: 1,
          modestbranding: 1,
          rel: 0,
          showinfo: 0,
          iv_load_policy: 3,
          enablejsapi: 1,
          origin: window.location.origin,
        },
        events: {
          onReady: (event: any) => {
            if (playerRef.current !== event.target) return;
            const iframe = event.target.getIframe?.();
            iframe?.setAttribute?.('allowfullscreen', '');
            const latest = playback.current;
            setIsPlayerReady(true);
            if (!latest.currentTrack || latest.currentTrack.id !== loadedTrackId.current) return;
            const checkpoint = initialCheckpoint.current;
            if (checkpoint?.trackId === latest.currentTrack.id) {
              const position = { videoId: latest.currentTrack.videoId, startSeconds: checkpoint.currentTime };
              setCurrentTime(checkpoint.currentTime);
              setDuration(latest.currentTrack.durationSeconds ?? 0);
              if (checkpoint.isPlaying) {
                event.target.loadVideoById(position);
              } else {
                event.target.cueVideoById(position);
              }
              return;
            }
            try {
              const raw = localStorage.getItem(checkpointKey);
              const saved = raw && JSON.parse(raw);
              if (saved?.id === loadedTrackId.current && Number.isFinite(saved.time) && saved.time >= 2) {
                if (displayMode) {
                  setCurrentTime(saved.time);
                  event.target.loadVideoById({ videoId: latest.currentTrack.videoId, startSeconds: saved.time });
                } else {
                  setResumeAt(saved.time);
                }
                return;
              }
            } catch {
              // Start normally if there is no readable checkpoint.
            }
            event.target.playVideo();
          },
          onAutoplayBlocked: () => setAutoplayBlocked(true),
          onStateChange: (event: any) => {
            if (playerRef.current !== event.target) return;
            const latest = playback.current;
            if (!latest.currentTrack || latest.currentTrack.id !== loadedTrackId.current) return;
            if (event.data === 0) {
              setIsPlaying(false);
              savePosition(loadedTrackId.current, 0);
              latest.onEnded();
            } else if (event.data === 1) {
              setIsPlaying(true);
              setAutoplayBlocked(false);
              const dur = Math.floor(event.target.getDuration() || latest.currentTrack.durationSeconds || 0);
              setDuration(dur);
              latest.onPlaybackState?.('playing', event.target.getCurrentTime());
            } else if (event.data === 2) {
              setIsPlaying(false);
              const time = event.target.getCurrentTime();
              setCurrentTime(time);
              savePosition(loadedTrackId.current, time);
              latest.onPlaybackState?.('paused', time);
            }
          },
          onError: (_event: any) => {
            const latest = playback.current;
            if (!latest.currentTrack || latest.currentTrack.id !== loadedTrackId.current) return;
            toast.error(latest.t('unembeddableToast'));
            if (latest.onError) {
              latest.onError(latest.currentTrack.title);
            } else {
              latest.onSkip?.();
            }
          },
        },
      });
      loadedTrackId.current = trackId;
    } else if (isPlayerReady && loadedTrackId.current !== trackId) {
      try {
        loadedTrackId.current = trackId;
        playerRef.current.loadVideoById(videoId);
        setResumeAt(null);
        setAutoplayBlocked(false);
        setCurrentTime(0);
        setDuration(playback.current.currentTrack?.durationSeconds ?? 0);
      } catch (err) {
        console.error('Error loading video by ID:', err);
      }
    }
  }, [trackId, videoId, isApiReady, isPlayerReady, checkpointKey, savePosition, displayMode]);

  useEffect(() => {
    if (isPlayerReady && seekRequest && loadedTrackId.current !== null) {
      const player = playerRef.current;
      const videoId = playback.current.currentTrack?.videoId;
      const cued = window.YT.PlayerState?.CUED;
      // Seeking a cued video can start playback, so keep it cued at the new position.
      if (videoId && cued !== undefined && player.getPlayerState?.() === cued) {
        player.cueVideoById({ videoId, startSeconds: seekRequest.time });
      } else {
        player.seekTo(seekRequest.time, true);
      }
      setCurrentTime(seekRequest.time);
      savePosition(loadedTrackId.current, seekRequest.time);
      playback.current.onTimeUpdate?.(seekRequest.time, playerRef.current.getDuration() || playback.current.currentTrack?.durationSeconds || 0, true, playback.current.isPlaying);
    }
  }, [isPlayerReady, seekRequest, savePosition]);

  useEffect(() => {
    if (!isPlayerReady || !playbackCommand || playbackCommand.trackId !== loadedTrackId.current) return;
    if (playbackCommand.state === 'playing') {
      setResumeAt(null);
      playerRef.current.playVideo();
    } else {
      playerRef.current.pauseVideo();
    }
  }, [isPlayerReady, playbackCommand]);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
      return;
    }
    const iframe = playerRef.current?.getIframe?.() as
      | (HTMLIFrameElement & { webkitRequestFullscreen?: () => Promise<void> | void })
      | undefined;
    const target = (iframe ?? containerRef.current) as
      | (HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void })
      | null;
    if (!target) return;
    if (typeof target.requestFullscreen === 'function') {
      void target.requestFullscreen().catch(() => {});
    } else {
      target.webkitRequestFullscreen?.();
    }
  }, []);

  useImperativeHandle(ref, () => ({ toggleFullscreen }), [toggleFullscreen]);

  return (
    <div ref={containerRef} className="min-w-0 fullscreen:flex fullscreen:flex-col fullscreen:justify-center fullscreen:bg-black">
      <div
        onMouseMove={resetControlsTimer}
        onFocusCapture={resetControlsTimer}
        onTouchStart={resetControlsTimer}
        onMouseLeave={() => {
          if (isPlaying) {
            setShowControls(false);
          }
        }}
        className={`relative flex flex-col w-full aspect-video ${
          displayMode ? 'max-h-[calc(100dvh-5rem)]' : 'max-h-[70vh]'
        } fullscreen:max-h-none fullscreen:h-screen fullscreen:rounded-none fullscreen:border-0 bg-black rounded-2xl overflow-hidden border border-party-glowBorder shadow-xl group transition-all duration-300`}
      >
        <div className="w-full h-full relative">
          <div className="w-full h-full">
            <div id="youtube-player-iframe" ref={playerMount} className="w-full h-full" />
          </div>

          {!currentTrack && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-party-card via-party-dark to-black text-center p-8">
              <div className="w-16 h-16 rounded-2xl bg-purple-500/15 border border-purple-500/30 flex items-center justify-center text-party-neonPurple mb-4">
                <Music className="w-8 h-8" />
              </div>
              <h2 className="text-xl sm:text-2xl font-bold text-white mb-2">
                {t('waitingTitle')}
              </h2>
              <p className="text-gray-400 max-w-md text-xs sm:text-sm mb-5">
                {t('waitingDesc')}
              </p>
              <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-party-card border border-party-glowBorder text-party-neonCyan font-mono font-semibold text-xs">
                <span>{t('roomCodeLabel')}:</span>
                <span className="text-white tracking-wider">{roomCode}</span>
              </div>
            </div>
          )}
        </div>

        {displayMode && autoplayBlocked && currentTrack && (
          <div className="absolute inset-0 z-20 grid place-items-center bg-black/70 p-4">
            <button type="button" onClick={() => playerRef.current?.playVideo()}
              className="min-h-11 rounded-lg bg-party-neonPurple px-4 py-2 text-sm font-semibold">
              {t('startTvPlayback')}
            </button>
          </div>
        )}

        {resumeAt !== null && (
          <div className="absolute inset-0 z-20 flex flex-wrap items-center justify-center gap-2 bg-black/75 p-4">
            <button className="rounded-lg bg-party-neonPurple px-4 py-2 text-sm" onClick={() => {
              playerRef.current.seekTo(resumeAt, true);
              playerRef.current.playVideo();
              setCurrentTime(resumeAt);
              setResumeAt(null);
            }}>{t('resumePlayback', { time: formatDuration(resumeAt) })}</button>
            <button className="rounded-lg bg-party-cardHover px-4 py-2 text-sm" onClick={() => {
              playerRef.current.seekTo(0, true);
              playerRef.current.playVideo();
              savePosition(loadedTrackId.current, 0);
              setResumeAt(null);
            }}>{t('restartTrack')}</button>
          </div>
        )}

        {currentTrack && (
          <div
            className={`absolute top-0 inset-x-0 p-4 sm:p-5 bg-gradient-to-b from-black/85 via-black/40 to-transparent flex items-start justify-between gap-3 z-10 pointer-events-none transition-opacity duration-300 ${
              showControls ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <div className="flex items-center gap-3">
              <AudioVisualizer isPlaying={isPlaying} />
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-party-neonCyan">{t('nowPlaying')}</span>
                <h3 className="text-base sm:text-lg font-bold text-white line-clamp-1">
                  {currentTrack.title}
                </h3>
                <p className="text-xs text-gray-300 flex items-center gap-2">
                  <span>{currentTrack.channelTitle}</span>
                  <span>•</span>
                  <span className="text-purple-300">{t('addedBy')} {currentTrack.addedBy}</span>
                </p>
                {karaoke && currentTrack.singer && (
                  <p className="text-sm text-party-neonCyan">{t('sungBy', { name: currentTrack.singer })}</p>
                )}
                {karaoke && nextSinger && (
                  <p className="text-xs text-gray-200">{t('nextSinger', { name: nextSinger })}</p>
                )}
              </div>
            </div>

            {onSkip && (
              <button
                type="button"
                onClick={onSkip}
                className={`p-2 rounded-full bg-party-cardHover/90 hover:bg-gray-700 text-gray-200 hover:text-white border border-party-glowBorder transition-colors ${
                  showControls ? 'pointer-events-auto' : 'pointer-events-none'
                }`}
                title="Skip Track"
              >
                <SkipForward className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
      </div>
      {karaoke && currentTrack && (
        <KaraokeLyrics key={currentTrack.id} title={currentTrack.title} artist={currentTrack.channelTitle}
          duration={Math.round(trackDuration || (loadedTrackId.current === trackId ? duration : 0))}
          currentTime={currentTime} isPlaying={isPlaying} readTime={readPlayerTime} />
      )}
    </div>
  );
});

HostPlayer.displayName = 'HostPlayer';
