'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import type { PlaybackCheckpoint, PlaybackCommand, QueueItem } from '@partytube/shared-types';
import { Play, Pause, SkipForward, Volume2, VolumeX, Maximize2, Music } from 'lucide-react';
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

export const HostPlayer: React.FC<HostPlayerProps> = ({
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
}) => {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const initialCheckpoint = useRef(initialPlayback);
  const playerMount = useRef<HTMLDivElement>(null);
  const playerRef = useRef<any>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [resumeAt, setResumeAt] = useState<number | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(80);
  const [isApiReady, setIsApiReady] = useState(false);
  const [isPlayerReady, setIsPlayerReady] = useState(false);
  const loadedTrackId = useRef<string | null>(null);
  const playback = useRef({ currentTrack, onEnded, onSkip, onError, onPlaybackState, onTimeUpdate, isPlaying, volume, t });
  const trackId = currentTrack?.id;
  const videoId = currentTrack?.videoId;
  const trackDuration = currentTrack?.durationSeconds ?? 0;
  const readPlayerTime = useCallback(() => playerRef.current?.getCurrentTime?.(), []);

  useEffect(() => {
    initialCheckpoint.current = initialPlayback;
  }, [initialPlayback]);

  useEffect(() => {
    playback.current = { currentTrack, onEnded, onSkip, onError, onPlaybackState, onTimeUpdate, isPlaying, volume, t };
  }, [currentTrack, onEnded, onSkip, onError, onPlaybackState, onTimeUpdate, isPlaying, volume, t]);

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
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubValue, setScrubValue] = useState<number | null>(null);
  const pendingScrub = useRef<number | null>(null);

  // Controls visibility & auto-hide (after 3s of mouse inactivity)
  const [showControls, setShowControls] = useState(true);
  const controlsTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const resetControlsTimer = useCallback(() => {
    setShowControls(true);
    if (controlsTimeoutRef.current) {
      clearTimeout(controlsTimeoutRef.current);
    }
    if (isPlaying && !isScrubbing) {
      controlsTimeoutRef.current = setTimeout(() => {
        setShowControls(false);
      }, 3000);
    }
  }, [isPlaying, isScrubbing]);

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
    if (!isPlaying || isScrubbing) return;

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
  }, [isPlaying, isScrubbing, trackDuration, onTimeUpdate, savePosition]);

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
      pendingScrub.current = null;
      setScrubValue(null);
      setIsScrubbing(false);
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
          controls: 0,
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
            const latest = playback.current;
            event.target.setVolume(latest.volume);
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
        pendingScrub.current = null;
        setScrubValue(null);
        setIsScrubbing(false);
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

  const togglePlayPause = () => {
    if (!playerRef.current) return;
    if (isPlaying) {
      playerRef.current.pauseVideo();
      setIsPlaying(false);
    } else {
      playerRef.current.playVideo();
      setIsPlaying(true);
    }
  };

  const toggleMute = () => {
    if (!playerRef.current) return;
    if (isMuted) {
      playerRef.current.unMute();
      setIsMuted(false);
    } else {
      playerRef.current.mute();
      setIsMuted(true);
    }
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newVol = parseInt(e.target.value, 10);
    setVolume(newVol);
    if (playerRef.current) {
      playerRef.current.setVolume(newVol);
      if (newVol > 0 && isMuted) {
        playerRef.current.unMute();
        setIsMuted(false);
      }
    }
  };

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen?.();
    } else {
      document.exitFullscreen?.();
    }
  };

  // Scrubber Handlers (Seeking)
  const handleScrubChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseInt(e.target.value, 10);
    pendingScrub.current = val;
    setIsScrubbing(true);
    setScrubValue(val);
  };

  const handleScrubCommit = () => {
    const time = pendingScrub.current;
    pendingScrub.current = null;
    if (time !== null && playerRef.current?.seekTo) {
      playerRef.current.seekTo(time, true);
      setCurrentTime(time);
      savePosition(loadedTrackId.current, time);
      onTimeUpdate?.(time, duration, true, isPlaying);
    }
    setScrubValue(null);
    setIsScrubbing(false);
  };

  const currentDisplayTime = scrubValue ?? currentTime;
  const progressPercent = duration > 0 ? (currentDisplayTime / duration) * 100 : 0;

  return (
    <div ref={containerRef} className="min-w-0 fullscreen:flex fullscreen:flex-col fullscreen:justify-center fullscreen:bg-black">
      <div
        onMouseMove={resetControlsTimer}
        onFocusCapture={resetControlsTimer}
        onClick={resetControlsTimer}
        onTouchStart={resetControlsTimer}
        onMouseLeave={() => {
          if (isPlaying && !isScrubbing) {
            setShowControls(false);
          }
        }}
        className={`relative flex flex-col w-full aspect-video max-h-[70vh] bg-black rounded-2xl overflow-hidden border border-party-glowBorder shadow-xl group transition-all duration-300 ${
          !showControls && isPlaying ? 'cursor-none' : 'cursor-default'
        }`}
      >
        <div className="w-full h-full relative">
          <div className="w-full h-full pointer-events-none">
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
            className={`absolute top-0 inset-x-0 p-4 sm:p-5 bg-gradient-to-b from-black/85 via-black/40 to-transparent flex items-start justify-between z-10 transition-opacity duration-300 ${
              showControls ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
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
          </div>
        )}

        {currentTrack && (
          <div
            className={`absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/95 via-black/70 to-transparent p-4 flex flex-col gap-2 z-10 transition-opacity duration-300 ${
              showControls ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
            }`}
          >
            {/* YouTube-style Timeline Scrubber Bar */}
            <div className="flex items-center gap-3 w-full">
              <span className="text-[11px] font-mono font-medium text-gray-300 min-w-[32px]">
                {formatDuration(currentDisplayTime)}
              </span>

              <div className="relative flex-1 flex items-center group/scrubber cursor-pointer">
                {/* Visual Track */}
                <div className="w-full h-1.5 group-hover/scrubber:h-2 bg-gray-700/70 rounded-full overflow-hidden transition-all relative">
                  <div
                    className="h-full bg-gradient-to-r from-party-neonPurple to-party-neonPink rounded-full transition-all"
                    style={{ width: `${Math.min(100, Math.max(0, progressPercent))}%` }}
                  />
                </div>

                {/* Native Range Input for Smooth Drag & Click Seeking */}
                <input
                  type="range"
                  min={0}
                  max={duration || 100}
                  value={currentDisplayTime}
                  onChange={handleScrubChange}
                  onPointerUp={handleScrubCommit}
                  onPointerCancel={() => {
                    pendingScrub.current = null;
                    setScrubValue(null);
                    setIsScrubbing(false);
                  }}
                  onKeyUp={handleScrubCommit}
                  onBlur={handleScrubCommit}
                  aria-label={t('playbackPosition')}
                  className="absolute inset-0 w-full opacity-0 cursor-pointer"
                />
              </div>

              <span className="text-[11px] font-mono font-medium text-gray-400 min-w-[32px]">
                {formatDuration(duration)}
              </span>
            </div>

            {/* Player Bottom Controls */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <button
                  onClick={togglePlayPause}
                  className="p-2.5 rounded-full bg-party-neonPurple text-white hover:bg-purple-600 active:scale-95 transition-all shadow-md shadow-party-neonPurple/30"
                  title={isPlaying ? 'Pause' : 'Play'}
                >
                  {isPlaying ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current ml-0.5" />}
                </button>

                {onSkip && (
                  <button
                    onClick={onSkip}
                    className="p-2 rounded-full bg-party-cardHover hover:bg-gray-700 text-gray-200 hover:text-white border border-party-glowBorder transition-colors"
                    title="Skip Track"
                  >
                    <SkipForward className="h-4 w-4" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-3.5">
                <div className="flex items-center gap-2">
                  <button onClick={toggleMute} className="text-gray-300 hover:text-white transition">
                    {isMuted || volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                  </button>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={isMuted ? 0 : volume}
                    onChange={handleVolumeChange}
                    className="w-20 sm:w-24 accent-party-neonPurple cursor-pointer h-1.5 bg-gray-700 rounded-lg"
                  />
                </div>

                {!displayMode && (
                  <button onClick={toggleFullscreen}
                    className="p-1.5 text-gray-300 hover:text-white rounded-lg hover:bg-party-cardHover transition"
                    title="Fullscreen">
                    <Maximize2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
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
};
