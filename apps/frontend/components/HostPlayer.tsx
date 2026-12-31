'use client';

import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState, useCallback } from 'react';
import type { PlaybackCheckpoint, PlaybackCommand, QueueItem, SkipSegment } from '@partytube/shared-types';
import confetti from 'canvas-confetti';
import { JoinCode } from './QRCodeCard';
import { SkipForward, Minimize, FastForward, Search } from 'lucide-react';
import { KaraokeLyrics } from './KaraokeLyrics';
import { AudioVisualizer } from './AudioVisualizer';
import { getSkipSegments } from '@/lib/api';
import { attachAudioUnlockListeners, playEndApplause, stopEndApplause, unlockAudio } from '@/lib/soundEffects';
import { formatDuration } from '@/lib/utils';
import { toast } from 'sonner';
import { useTranslation } from '@/lib/i18n';

declare global {
  interface Window {
    YT: any;
    onYouTubeIframeAPIReady: () => void;
  }
}

const STALL_TIMEOUT_MS = 20_000;

export interface HostPlayerHandle {
  toggleFullscreen: () => void;
  togglePlayPause: () => void;
  play: () => void;
  pause: () => void;
}

interface HostPlayerProps {
  currentTrack: QueueItem | null;
  nextTrack?: Pick<QueueItem, 'id' | 'title' | 'singer' | 'addedBy' | 'thumbnailUrl'> | null;
  upcomingQueue?: QueueItem[];
  showQueueOverlay?: boolean;
  nextSinger?: string | null;
  hasNext?: boolean;
  karaoke?: boolean;
  hideVideo?: boolean;
  skipIntro?: boolean;
  endApplause?: boolean;
  testApplauseId?: number;
  mirrorMode?: boolean;
  syncTime?: number;
  syncPlaying?: boolean;
  onEnded: () => void;
  onSkip?: () => void;
  displayMode?: boolean;
  kioskMode?: boolean;
  initialPlayback?: PlaybackCheckpoint;
  playbackCommand?: PlaybackCommand | null;
  onError?: (trackTitle?: string, interrupted?: boolean) => void;
  onTimeUpdate?: (currentTime: number, duration: number, persistPosition?: boolean, isPlaying?: boolean) => void;
  onPlaybackState?: (state: 'playing' | 'paused', time: number) => void;
  seekRequest?: { time: number } | null;
  roomCode: string;
  title?: string;
  showQr?: boolean;
  reaction?: { emoji: string; id: number };
}

export const HostPlayer = forwardRef<HostPlayerHandle, HostPlayerProps>(({
  currentTrack,
  nextTrack,
  upcomingQueue,
  showQueueOverlay = false,
  nextSinger,
  hasNext = false,
  karaoke,
  hideVideo = false,
  skipIntro = true,
  endApplause = true,
  testApplauseId,
  mirrorMode = false,
  syncTime,
  syncPlaying,
  onEnded,
  onSkip,
  displayMode = false,
  kioskMode = false,
  initialPlayback,
  playbackCommand,
  onError,
  onTimeUpdate,
  onPlaybackState,
  seekRequest,
  roomCode, title, showQr, reaction,
}, ref) => {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const initialCheckpoint = useRef(initialPlayback);
  const playerMount = useRef<HTMLDivElement>(null);
  const playerRef = useRef<any>(null);
  const [cheer, setCheer] = useState<typeof reaction>();
  const [applauseBanner, setApplauseBanner] = useState<string | null>(null);
  const [introTrack, setIntroTrack] = useState<QueueItem | null>(null);
  const [showUpNext, setShowUpNext] = useState(false);
  const syncTimeRef = useRef(syncTime);
  syncTimeRef.current = syncTime;
  const lastConfettiRef = useRef(0);
  useEffect(() => {
    if (!reaction || Date.now() - reaction.id >= 2000) return;
    setCheer(reaction);
    const now = Date.now();
    const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!kioskMode && !reducedMotion && now - lastConfettiRef.current >= 3000) {
      lastConfettiRef.current = now;
      void confetti({
        particleCount: 22,
        spread: 52,
        startVelocity: 32,
        origin: { x: 0.86, y: 0.82 },
        colors: ['#f4bc59', '#fbce84', '#f5f2ea', '#fc9f99', '#84cc9b'],
        disableForReducedMotion: true,
      });
    }
    const timer = setTimeout(() => setCheer(undefined), 2000);
    return () => clearTimeout(timer);
  }, [reaction, kioskMode]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [playbackFailed, setPlaybackFailed] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const paused = useRef(false);
  const lastPosition = useRef(0);
  const lastDuration = useRef(0);
  const retryPosition = useRef<number | undefined>(undefined);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const autoplayBtnRef = useRef<HTMLButtonElement>(null);
  const [resumeAt, setResumeAt] = useState<number | null>(null);
  const [isApiReady, setIsApiReady] = useState(false);
  const [isPlayerReady, setIsPlayerReady] = useState(false);
  const [skipNotice, setSkipNotice] = useState<'skippedIntroNotice' | 'skippedOutroNotice' | null>(null);
  const skipSegmentsRef = useRef<SkipSegment[]>([]);
  const skippedSegmentsRef = useRef<Set<string>>(new Set());
  const loadedTrackId = useRef<string | null>(null);
  const hideVideoRef = useRef(hideVideo);
  const endApplauseRef = useRef(endApplause);
  const mirrorModeRef = useRef(mirrorMode);
  const kioskModeRef = useRef(kioskMode);
  const celebratedTrackIdRef = useRef<string | null>(null);
  const endedRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSavedAtRef = useRef(0);
  const playback = useRef({ currentTrack, onEnded, onSkip, onError, onPlaybackState, onTimeUpdate, isPlaying, t });
  const trackId = currentTrack?.id;
  const videoId = currentTrack?.videoId;
  const trackDuration = currentTrack?.durationSeconds ?? 0;
  const readPlayerTime = useCallback(() => playerRef.current?.getCurrentTime?.(), []);

  useEffect(() => {
    endApplauseRef.current = endApplause;
    mirrorModeRef.current = mirrorMode;
    kioskModeRef.current = kioskMode;
  }, [endApplause, mirrorMode, kioskMode]);

  useEffect(() => {
    const detach = attachAudioUnlockListeners();
    return () => {
      detach();
      stopEndApplause();
      if (endedRetryTimerRef.current) {
        clearTimeout(endedRetryTimerRef.current);
        endedRetryTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!applauseBanner) return;
    const timer = setTimeout(() => setApplauseBanner(null), 3400);
    return () => clearTimeout(timer);
  }, [applauseBanner]);

  useEffect(() => {
    if (!testApplauseId || mirrorModeRef.current) return;
    playEndApplause();
    setApplauseBanner(playback.current.t('applauseBannerGeneric'));
  }, [testApplauseId]);

  const triggerEndApplause = useCallback((track: QueueItem | null, endedTime?: number) => {
    if (!endApplauseRef.current || mirrorModeRef.current || !track) return;
    if (celebratedTrackIdRef.current === track.id) return;
    const durationSec = lastDuration.current || track.durationSeconds || 0;
    const positionSec = Math.max(
      lastPosition.current,
      typeof endedTime === 'number' && Number.isFinite(endedTime) ? endedTime : 0,
    );
    const playedEnough = positionSec >= 3 || (durationSec > 0 && durationSec <= 15);
    if (!playedEnough) return;

    celebratedTrackIdRef.current = track.id;
    playEndApplause();

    const singerName = (track.singer || track.addedBy || '').trim();
    const displayName = singerName && !['Host (TV)', 'Host', 'Auto DJ'].includes(singerName) ? singerName : '';
    const latestT = playback.current.t;
    setApplauseBanner(
      displayName ? latestT('applauseBanner', { name: displayName }) : latestT('applauseBannerGeneric'),
    );

    const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!kioskModeRef.current && !reducedMotion) {
      void confetti({
        particleCount: 36,
        spread: 72,
        startVelocity: 36,
        origin: { x: 0.5, y: 0.78 },
        colors: ['#f4bc59', '#fbce84', '#f5f2ea', '#fc9f99', '#84cc9b'],
        disableForReducedMotion: true,
      });
    }
  }, []);

  useEffect(() => {
    initialCheckpoint.current = initialPlayback;
  }, [initialPlayback]);

  useEffect(() => {
    playback.current = { currentTrack, onEnded, onSkip, onError, onPlaybackState, onTimeUpdate, isPlaying, t };
  }, [currentTrack, onEnded, onSkip, onError, onPlaybackState, onTimeUpdate, isPlaying, t]);

  const checkpointKey = `partytube_playback_${roomCode}`;
  const savePosition = useCallback((id: string | null, time: number, force = false) => {
    if (!id || !Number.isFinite(time) || time < 0) return;
    const now = performance.now();
    if (!force && now - lastSavedAtRef.current < 5000) return;
    lastSavedAtRef.current = now;
    try {
      localStorage.setItem(checkpointKey, JSON.stringify({ id, time }));
    } catch {
      // Playback remains available when browser storage is unavailable.
    }
  }, [checkpointKey]);

  // Playback timeline states
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);

  useEffect(() => {
    hideVideoRef.current = hideVideo;
    if (hideVideo) {
      setCurrentTime(Math.floor(lastPosition.current));
    }
  }, [hideVideo]);

  useEffect(() => {
    const flushPosition = () => {
      if (loadedTrackId.current && lastPosition.current > 0) {
        savePosition(loadedTrackId.current, Math.floor(lastPosition.current), true);
      }
    };
    window.addEventListener('pagehide', flushPosition);
    return () => {
      window.removeEventListener('pagehide', flushPosition);
      flushPosition();
    };
  }, [savePosition]);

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

  const clearEndedRetry = useCallback(() => {
    if (endedRetryTimerRef.current) {
      clearTimeout(endedRetryTimerRef.current);
      endedRetryTimerRef.current = null;
    }
  }, []);

  const finishCurrentTrack = useCallback((endedTime?: number) => {
    const latest = playback.current;
    const finishedId = loadedTrackId.current;
    if (!finishedId || !latest.currentTrack || latest.currentTrack.id !== finishedId) return;
    setIsPlaying(false);
    savePosition(finishedId, 0, true);
    triggerEndApplause(latest.currentTrack, endedTime);
    latest.onEnded();
    clearEndedRetry();
    endedRetryTimerRef.current = setTimeout(() => {
      endedRetryTimerRef.current = null;
      if (playback.current.currentTrack?.id === finishedId && loadedTrackId.current === finishedId) {
        playback.current.onEnded();
      }
    }, 3000);
  }, [clearEndedRetry, savePosition, triggerEndApplause]);

  useEffect(() => {
    clearEndedRetry();
    paused.current = false;
    setIsBuffering(false);
    setCountdown(null);
    lastPosition.current = 0;
    lastDuration.current = 0;
    retryPosition.current = undefined;
    setPlaybackFailed(false);
    skipSegmentsRef.current = [];
    skippedSegmentsRef.current = new Set();
    setSkipNotice(null);
    setShowUpNext(false);
  }, [trackId]);

  // Announce the upcoming song title briefly when a new track starts from the beginning.
  useEffect(() => {
    const track = playback.current.currentTrack;
    if (!trackId || !track || track.id !== trackId) {
      setIntroTrack(null);
      return;
    }
    if (initialCheckpoint.current?.trackId === trackId && initialCheckpoint.current.currentTime >= 3) {
      setIntroTrack(null);
      return;
    }
    if (mirrorModeRef.current && (syncTimeRef.current ?? 0) >= 3) {
      setIntroTrack(null);
      return;
    }
    setIntroTrack(track);
    const timer = setTimeout(() => {
      setIntroTrack((prev) => (prev?.id === trackId ? null : prev));
    }, 3500);
    return () => clearTimeout(timer);
  }, [trackId]);

  // Fetch SponsorBlock non-music MV intro/outro segments when skipIntro is enabled.
  useEffect(() => {
    if (!skipIntro || !videoId) {
      skipSegmentsRef.current = [];
      return;
    }
    const controller = new AbortController();
    getSkipSegments(videoId, controller.signal)
      .then((segments) => {
        if (!controller.signal.aborted) {
          skipSegmentsRef.current = segments;
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [skipIntro, videoId]);

  useEffect(() => {
    if (!skipNotice) return;
    const timer = setTimeout(() => setSkipNotice(null), 3500);
    return () => clearTimeout(timer);
  }, [skipNotice]);

  const retryVideo = useCallback(() => {
    const track = playback.current.currentTrack;
    const player = playerRef.current;
    if (!track || track.id !== loadedTrackId.current || !player) return;
    paused.current = false;
    setCountdown(null);
    const startSeconds = lastPosition.current;
    retryPosition.current = startSeconds;
    setIsPlaying(false);
    setPlaybackFailed(false);
    setIsBuffering(true);
    player.loadVideoById({ videoId: track.videoId, startSeconds });
  }, []);

  // Never advance a deliberately paused song or discard the last song in a room.
  useEffect(() => {
    if (!trackId || !hasNext || !playbackFailed || countdown === null) return;
    if (countdown === 0) {
      const latest = playback.current;
      if (latest.currentTrack?.id === trackId && !paused.current) {
        latest.onError?.(latest.currentTrack.title, true);
      }
      setCountdown(null);
      return;
    }
    const timer = setTimeout(() => setCountdown(countdown - 1), 1000);
    return () => clearTimeout(timer);
  }, [countdown, hasNext, playbackFailed, trackId]);

  const recoverPlayback = useCallback(() => {
    setIsPlaying(false);
    setIsBuffering(false);
    const time = lastPosition.current;
    if (!paused.current && (retryPosition.current === undefined || time >= retryPosition.current + 10)) {
      retryVideo();
      return;
    }
    setPlaybackFailed(true);
    setCountdown(paused.current ? null : 15);
    playback.current.onPlaybackState?.('paused', time);
  }, [retryVideo]);

  // YouTube sometimes stops advancing without immediately firing onError.
  useEffect(() => {
    if (!trackId || (!isPlaying && !isBuffering) || playbackFailed) return;
    let previous = lastPosition.current;
    let lastProgress = performance.now();
    const interval = setInterval(() => {
      const player = playerRef.current;
      if (loadedTrackId.current !== trackId || paused.current || !player) return;
      const state = player.getPlayerState?.();
      if (state === 0) {
        finishCurrentTrack(player.getCurrentTime?.());
        return;
      }
      const position = player.getCurrentTime?.();
      const now = performance.now();
      if (Number.isFinite(position) && position > 0 && Math.abs(position - previous) >= 0.1) {
        previous = position;
        lastPosition.current = position;
        lastProgress = now;
      } else if (now - lastProgress >= STALL_TIMEOUT_MS) {
        lastProgress = now;
        if (lastDuration.current > 0 && lastPosition.current >= lastDuration.current - 1.5) {
          finishCurrentTrack(lastPosition.current);
        } else {
          recoverPlayback();
        }
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [trackId, isPlaying, isBuffering, playbackFailed, recoverPlayback, finishCurrentTrack]);

  // Periodic time polling while playing
  useEffect(() => {
    if (!isPlaying) return;

    const interval = setInterval(() => {
      if (playerRef.current && playerRef.current.getCurrentTime) {
        if (trackId !== loadedTrackId.current) return;
        if (playerRef.current.getPlayerState?.() === 0) {
          finishCurrentTrack(playerRef.current.getCurrentTime());
          return;
        }
        const position = playerRef.current.getCurrentTime();
        // While reloading, the IFrame API can report zero before media is ready.
        if (!Number.isFinite(position) || position <= 0) return;
        const cur = Math.floor(position);
        const dur = Math.floor(playerRef.current.getDuration() || trackDuration);
        if (!mirrorMode && skipIntro && skipSegmentsRef.current.length > 0) {
          const hit = skipSegmentsRef.current.find(
            (seg) =>
              position >= seg.start &&
              position < seg.end - 1.5 &&
              !skippedSegmentsRef.current.has(`${seg.start}-${seg.end}`),
          );
          if (hit) {
            skippedSegmentsRef.current.add(`${hit.start}-${hit.end}`);
            const isOutro = dur > 0 && hit.end >= dur - 2;
            setSkipNotice(isOutro ? 'skippedOutroNotice' : 'skippedIntroNotice');
            if (isOutro) {
              finishCurrentTrack(position);
              return;
            }
            playerRef.current.seekTo(hit.end, true);
            lastPosition.current = hit.end;
            if (hideVideoRef.current) setCurrentTime(Math.floor(hit.end));
            savePosition(loadedTrackId.current, Math.floor(hit.end), true);
            onTimeUpdate?.(Math.floor(hit.end), dur, true, true);
            return;
          }
        }
        lastPosition.current = position;
        if (hideVideoRef.current) {
          setCurrentTime((prev) => (prev === cur ? prev : cur));
        }
        savePosition(loadedTrackId.current, cur);
        if (dur > 0) lastDuration.current = dur;
        setDuration((prev) => (prev === dur ? prev : dur));
        const remaining = dur > 0 ? dur - position : 0;
        const shouldShowUpNext = dur >= 20 && remaining > 1 && remaining <= 15;
        setShowUpNext((prev) => (prev === shouldShowUpNext ? prev : shouldShowUpNext));
        if (onTimeUpdate) {
          onTimeUpdate(cur, dur, false, true);
        }
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [isPlaying, trackId, trackDuration, onTimeUpdate, savePosition, skipIntro, mirrorMode, finishCurrentTrack]);

  useEffect(() => {
    if (!isPlaying && !mirrorMode) {
      setShowUpNext(false);
    }
  }, [isPlaying, mirrorMode]);

  useEffect(() => {
    if (!mirrorMode) return;
    if (!trackId || !syncPlaying || typeof syncTime !== 'number') {
      setShowUpNext(false);
      return;
    }
    const dur = trackDuration || lastDuration.current;
    const remaining = dur > 0 ? dur - syncTime : 0;
    const shouldShowUpNext = dur >= 20 && remaining > 1 && remaining <= 15;
    setShowUpNext((prev) => (prev === shouldShowUpNext ? prev : shouldShowUpNext));
  }, [mirrorMode, syncTime, syncPlaying, trackDuration, trackId]);

  // Secondary/mirror TV displays stay synced to the primary TV timeline and play state.
  const lastMirrorSeekRef = useRef(0);
  useEffect(() => {
    if (!mirrorMode || !isPlayerReady || loadedTrackId.current !== trackId) return;
    const player = playerRef.current;
    if (!player) return;

    const state = player.getPlayerState?.();
    if (typeof syncPlaying === 'boolean') {
      if (syncPlaying && state !== 1 && state !== 3) {
        paused.current = false;
        player.playVideo?.();
      } else if (!syncPlaying && state === 1) {
        paused.current = true;
        player.pauseVideo?.();
      }
    }

    if (state !== 3 && typeof syncTime === 'number' && Number.isFinite(syncTime) && syncTime >= 0) {
      const local = player.getCurrentTime?.();
      const now = Date.now();
      if (typeof local === 'number' && Number.isFinite(local) && Math.abs(local - syncTime) > 3.5 && now - lastMirrorSeekRef.current >= 8000) {
        lastMirrorSeekRef.current = now;
        player.seekTo?.(syncTime, true);
        lastPosition.current = syncTime;
        if (hideVideoRef.current) setCurrentTime(Math.floor(syncTime));
      }
    }
  }, [mirrorMode, isPlayerReady, trackId, syncTime, syncPlaying]);

  // YouTube Player Initialization
  useEffect(() => {
    if (!isApiReady) return;

    if (!trackId || !videoId) {
      clearEndedRetry();
      if (isPlayerReady && loadedTrackId.current !== null) {
        playerRef.current.stopVideo?.();
        playerRef.current.clearVideo?.();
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
              lastPosition.current = checkpoint.currentTime;
              setCurrentTime(checkpoint.currentTime);
              setDuration(latest.currentTrack.durationSeconds ?? 0);
              if (checkpoint.isPlaying) {
                event.target.loadVideoById(position);
              } else {
                paused.current = true;
                event.target.cueVideoById(position);
              }
              return;
            }
            try {
              const raw = localStorage.getItem(checkpointKey);
              const saved = raw && JSON.parse(raw);
              if (saved?.id === loadedTrackId.current && Number.isFinite(saved.time) && saved.time >= 2) {
                if (displayMode) {
                  lastPosition.current = saved.time;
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
          onAutoplayBlocked: () => {
            setIsBuffering(false);
            setAutoplayBlocked(true);
          },
          onStateChange: (event: any) => {
            if (playerRef.current !== event.target) return;
            const latest = playback.current;
            if (!latest.currentTrack || latest.currentTrack.id !== loadedTrackId.current) return;
            setIsBuffering(event.data === 3);
            if (event.data === 0) {
              finishCurrentTrack(event.target.getCurrentTime?.());
            } else if (event.data === 1) {
              paused.current = false;
              setPlaybackFailed(false);
              setIsPlaying(true);
              setAutoplayBlocked(false);
              const dur = Math.floor(event.target.getDuration() || latest.currentTrack.durationSeconds || 0);
              if (dur > 0) lastDuration.current = dur;
              setDuration((prev) => (prev === dur ? prev : dur));
              latest.onPlaybackState?.('playing', event.target.getCurrentTime());
            } else if (event.data === 2) {
              const time = event.target.getCurrentTime();
              const dur = event.target.getDuration?.() || lastDuration.current || latest.currentTrack.durationSeconds || 0;
              if (!paused.current && dur > 0 && Number.isFinite(time) && time >= dur - 0.8) {
                finishCurrentTrack(time);
                return;
              }
              paused.current = true;
              setIsPlaying(false);
              if (Number.isFinite(time) && time > 0) lastPosition.current = time;
              setCurrentTime(time);
              savePosition(loadedTrackId.current, time, true);
              latest.onPlaybackState?.('paused', time);
            }
          },
          onError: (event: { target: unknown; data: number }) => {
            if (event.target !== playerRef.current) return;
            const latest = playback.current;
            if (!latest.currentTrack || latest.currentTrack.id !== loadedTrackId.current) return;
            if (event.data === 5) {
              recoverPlayback();
              return;
            }
            if (latest.onError) {
              latest.onError(latest.currentTrack.title);
            } else {
              toast.error(latest.t('unembeddableToast'));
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
  }, [trackId, videoId, isApiReady, isPlayerReady, checkpointKey, savePosition, displayMode, recoverPlayback, clearEndedRetry, finishCurrentTrack]);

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
      lastPosition.current = seekRequest.time;
      setCurrentTime(seekRequest.time);
      savePosition(loadedTrackId.current, seekRequest.time, true);
      playback.current.onTimeUpdate?.(seekRequest.time, playerRef.current.getDuration() || playback.current.currentTrack?.durationSeconds || 0, true, playback.current.isPlaying);
    }
  }, [isPlayerReady, seekRequest, savePosition]);

  const handledCommand = useRef<PlaybackCommand | null>(null);
  useEffect(() => {
    if (!isPlayerReady || !playbackCommand || playbackCommand.trackId !== loadedTrackId.current) return;
    if (handledCommand.current === playbackCommand) return;
    handledCommand.current = playbackCommand;
    if (playbackCommand.state === 'playing') {
      setResumeAt(null);
      if (playbackFailed) retryVideo();
      else playerRef.current.playVideo();
    } else {
      paused.current = true;
      setIsBuffering(false);
      setCountdown(null);
      playerRef.current.pauseVideo();
    }
  }, [isPlayerReady, playbackCommand, playbackFailed, retryVideo]);

  useEffect(() => {
    if (!expanded) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const exit = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', exit);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', exit);
    };
  }, [expanded]);

  const toggleFullscreen = useCallback(() => {
    if (expanded) {
      setExpanded(false);
      return;
    }
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
      return;
    }
    // Keep the lyrics, join code and audience reactions in the fullscreen surface.
    const target = containerRef.current as
      | (HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void })
      | null;
    if (!target) return;
    if (typeof target.requestFullscreen === 'function') {
      void target.requestFullscreen().catch(() => setExpanded(true));
    } else if (target.webkitRequestFullscreen) {
      void target.webkitRequestFullscreen()?.catch(() => setExpanded(true));
    } else {
      setExpanded(true);
    }
  }, [expanded]);

  useEffect(() => {
    if (autoplayBlocked) {
      autoplayBtnRef.current?.focus();
    }
  }, [autoplayBlocked]);

  const play = useCallback(() => {
    unlockAudio();
    const player = playerRef.current;
    if (!player || !loadedTrackId.current) return;
    setResumeAt(null);
    if (playbackFailed) retryVideo();
    else player.playVideo?.();
  }, [playbackFailed, retryVideo]);

  const pause = useCallback(() => {
    const player = playerRef.current;
    if (!player || !loadedTrackId.current) return;
    paused.current = true;
    setIsBuffering(false);
    setCountdown(null);
    player.pauseVideo?.();
  }, []);

  const togglePlayPause = useCallback(() => {
    if (isPlaying) pause();
    else play();
  }, [isPlaying, pause, play]);

  useImperativeHandle(ref, () => ({ toggleFullscreen, togglePlayPause, play, pause }), [toggleFullscreen, togglePlayPause, play, pause]);

  return (
    <div ref={containerRef} className={`stage min-w-0 ${expanded ? 'expanded' : ''} ${displayMode ? 'tv-stage' : ''} ${kioskMode ? 'kiosk' : ''} ${karaoke ? 'singing' : ''}`}>
      <button className="exit-stage icon-btn" aria-label={t('close')} onClick={toggleFullscreen}><Minimize size={19} /></button>
      <div
        onMouseMove={resetControlsTimer}
        onFocusCapture={resetControlsTimer}
        onTouchStart={resetControlsTimer}
        onMouseLeave={() => {
          if (isPlaying) {
            setShowControls(false);
          }
        }}
        className={`stage-video relative flex flex-col w-full ${
          kioskMode ? 'flex-1 min-h-0 rounded-none border-0' : displayMode ? 'aspect-video max-h-[calc(100dvh-5rem)] rounded-2xl border border-party-line' : 'aspect-video max-h-[70vh] rounded-2xl border border-party-line'
        } bg-black overflow-hidden group`}
      >
        <div className="w-full h-full relative">
          <div className="w-full h-full">
            <div id="youtube-player-iframe" ref={playerMount} className="w-full h-full" />
          </div>

          {hideVideo && currentTrack && (
            <KaraokeLyrics
              key={`stage-${currentTrack.id}`}
              stageMode
              videoId={currentTrack.videoId}
              title={currentTrack.title}
              artist={currentTrack.channelTitle}
              thumbnailUrl={currentTrack.thumbnailUrl}
              addedBy={currentTrack.addedBy}
              singer={karaoke ? currentTrack.singer || currentTrack.addedBy : undefined}
              nextSinger={karaoke ? nextSinger : undefined}
              duration={Math.round(trackDuration || (loadedTrackId.current === trackId ? duration : 0))}
              currentTime={currentTime}
              isPlaying={isPlaying}
              readTime={readPlayerTime}
            />
          )}

          {skipNotice && currentTrack && (
            <div
              role="status"
              className="pointer-events-none absolute bottom-4 left-4 z-[18] inline-flex items-center gap-2 rounded-full border border-party-accent/40 bg-black/80 px-3.5 py-1.5 text-xs font-medium text-party-accent shadow-lg backdrop-blur sm:text-sm"
            >
              <FastForward className="h-3.5 w-3.5" aria-hidden="true" />
              {t(skipNotice)}
            </div>
          )}

          {showQueueOverlay && currentTrack && !showQr && !playbackFailed && !autoplayBlocked && resumeAt === null && !introTrack && (
            <div
              role="status"
              className="pointer-events-none absolute top-4 right-4 z-[18] w-[min(42cqw,320px)] max-w-[85%] rounded-xl border border-party-line bg-black/85 p-3.5 text-left text-white shadow-xl backdrop-blur"
            >
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-party-accent">
                {t('upNext')} · {(upcomingQueue ?? []).length}
              </p>
              {upcomingQueue && upcomingQueue.length > 0 ? (
                <ol className="space-y-1.5">
                  {upcomingQueue.slice(0, 5).map((item, idx) => (
                    <li key={item.id} className="flex items-start gap-2 text-xs">
                      <span className="mt-0.5 font-mono text-party-accent">{idx + 1}.</span>
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-1 font-medium text-white">{item.title}</p>
                        <p className="truncate text-[11px] text-white/65">
                          {karaoke ? t('sungBy', { name: item.singer || item.addedBy }) : item.addedBy}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-xs text-white/70">{t('queueEmpty')}</p>
              )}
            </div>
          )}

          {showUpNext && currentTrack && nextTrack && !showQr && !playbackFailed && !autoplayBlocked && resumeAt === null && !introTrack && (
            <div
              role="status"
              className="pointer-events-none absolute bottom-4 right-4 z-[18] flex max-w-[min(86%,380px)] items-center gap-3 rounded-xl border border-party-accent/40 bg-black/85 px-3.5 py-2.5 text-left shadow-xl backdrop-blur"
            >
              {nextTrack.thumbnailUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={nextTrack.thumbnailUrl}
                  alt=""
                  className="h-11 w-16 shrink-0 rounded-md border border-white/10 object-cover"
                />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-party-accent">
                  {t('upNext')}
                </p>
                <p className="line-clamp-1 text-sm font-semibold text-white">
                  {nextTrack.title}
                </p>
                <p className="truncate text-xs text-white/70">
                  {karaoke
                    ? t('sungBy', { name: nextTrack.singer || nextTrack.addedBy })
                    : nextTrack.addedBy}
                </p>
              </div>
            </div>
          )}

          {applauseBanner && (
            <div
              role="status"
              className="pointer-events-none absolute bottom-5 left-1/2 z-[19] -translate-x-1/2 inline-flex max-w-[90%] items-center gap-2 rounded-full border border-party-accent/60 bg-black/85 px-5 py-2 text-sm font-semibold text-party-accent shadow-xl backdrop-blur sm:text-base"
            >
              <span aria-hidden="true">👏</span>
              <span className="truncate">{applauseBanner}</span>
              <span aria-hidden="true">🎉</span>
            </div>
          )}

          {introTrack && currentTrack && introTrack.id === currentTrack.id && !showQr && !playbackFailed && !autoplayBlocked && resumeAt === null && (
            <div
              role="status"
              aria-live="polite"
              className="song-intro-card pointer-events-none absolute inset-0 z-[19] flex flex-col items-center justify-center gap-3 bg-party-canvas/95 px-6 text-center backdrop-blur-sm"
            >
              {introTrack.thumbnailUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={introTrack.thumbnailUrl}
                  alt=""
                  className="h-[clamp(64px,22cqh,150px)] aspect-video rounded-xl border border-party-line object-cover shadow-lg"
                />
              )}
              <p className="text-[clamp(0.75rem,2.2cqh,1.1rem)] font-semibold uppercase tracking-[0.2em] text-party-accent">
                {t('startingSong')}
              </p>
              <h2 className="max-w-[90%] line-clamp-2 text-[clamp(1.2rem,4.2cqw,3rem)] font-bold leading-tight text-party-ink">
                {introTrack.title}
              </h2>
              <p className="max-w-[85%] truncate text-[clamp(0.8rem,2.4cqh,1.25rem)] text-party-soft">
                {introTrack.channelTitle}
                {' · '}
                {karaoke
                  ? t('sungBy', { name: introTrack.singer || introTrack.addedBy })
                  : `${t('addedBy')} ${introTrack.addedBy}`}
              </p>
            </div>
          )}

          {(!currentTrack || showQr) && (
            displayMode && !showQr ? (
              <div className="waiting-screen">
                <div className="flex flex-col items-center gap-3 max-w-[85%]">
                  {title && <p className="truncate max-w-full text-sm font-medium text-party-soft sm:text-base">{title}</p>}
                  <div className="inline-flex items-center gap-3">
                    <Search className="h-[min(5cqw,5cqh)] w-[min(5cqw,5cqh)] shrink-0 text-party-accent" aria-hidden="true" />
                    <h2 className="font-bold text-party-ink">{t('tvConnectedStartHint')}</h2>
                  </div>
                </div>
                <div className="absolute bottom-[4cqh] right-[3.5cqw]">
                  <JoinCode roomCode={roomCode} compact />
                </div>
              </div>
            ) : (
              <div className="waiting-screen">
                <h2 className="truncate max-w-full font-bold">{title || t('waitingTitle')}</h2>
                <JoinCode roomCode={roomCode} large />
              </div>
            )
          )}
          {currentTrack && cheer && <span key={cheer.id} className="reaction" aria-hidden="true">{cheer.emoji}</span>}
        </div>

        {playbackFailed && currentTrack && (
          <div className="absolute inset-0 z-20 flex flex-col items-center gap-2 overflow-y-auto bg-black/90 px-3 py-4 text-center text-white">
            <p role="status" className="mt-auto">{t('interrupted')}</p>
            {hasNext && countdown !== null && <p className="text-sm">{t('skipAfterError', { seconds: countdown })}</p>}
            <button type="button" className="primary" onClick={() => retryVideo()}>{t('resumePlayback', { time: formatDuration(lastPosition.current) })}</button>
            <div className="mb-auto flex flex-wrap items-center justify-center gap-2">
              {hasNext && countdown !== null && <button type="button" className="secondary" onClick={() => setCountdown(null)}>{t('keepTrack')}</button>}
              {onSkip && <button type="button" className="secondary" onClick={onSkip}>{t('skipPlayback')}</button>}
              <a className="secondary" href={`https://www.youtube.com/watch?v=${encodeURIComponent(currentTrack.videoId)}&t=${Math.ceil(lastPosition.current)}s`}
                target="_blank" rel="noopener noreferrer" onClick={() => setCountdown(null)}>{t('openYoutube')}</a>
            </div>
          </div>
        )}

        {!playbackFailed && autoplayBlocked && currentTrack && (
          <div className="absolute inset-0 z-20 grid place-items-center bg-black/70 p-4">
            <button ref={autoplayBtnRef} type="button" onClick={() => { unlockAudio(); playerRef.current?.playVideo(); }}
              className="primary">
              {t('startTvPlayback')}
            </button>
          </div>
        )}

        {resumeAt !== null && (
          <div className="absolute inset-0 z-20 flex flex-wrap items-center justify-center gap-2 bg-black/75 p-4">
            <button className="primary" onClick={() => {
              lastPosition.current = resumeAt;
              playerRef.current.seekTo(resumeAt, true);
              playerRef.current.playVideo();
              setCurrentTime(resumeAt);
              setResumeAt(null);
            }}>{t('resumePlayback', { time: formatDuration(resumeAt) })}</button>
            <button className="rounded-lg bg-party-control px-4 py-2 text-sm" onClick={() => {
              playerRef.current.seekTo(0, true);
              playerRef.current.playVideo();
              savePosition(loadedTrackId.current, 0, true);
              setResumeAt(null);
            }}>{t('restartTrack')}</button>
          </div>
        )}

        {currentTrack && !hideVideo && (
          <div
            className={`video-overlay absolute top-0 inset-x-0 p-4 sm:p-5 bg-gradient-to-b from-black/85 via-black/40 to-transparent flex items-start justify-between gap-3 z-10 pointer-events-none transition-opacity duration-300 ${
              showControls ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <div className="flex items-center gap-3">
              <AudioVisualizer isPlaying={isPlaying && showControls} />
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-party-accent">{t('nowPlaying')}</span>
                <h3 className="text-base sm:text-lg font-bold text-party-ink line-clamp-1">
                  {currentTrack.title}
                </h3>
                <p className="text-xs text-party-soft flex items-center gap-2">
                  <span>{currentTrack.channelTitle}</span>
                  <span>•</span>
                  <span className="text-party-soft">{t('addedBy')} {currentTrack.addedBy}</span>
                </p>
              </div>
            </div>

            {onSkip && (
              <button
                type="button"
                onClick={onSkip}
                className={`p-3.5 rounded-full bg-party-control hover:bg-party-hover text-party-ink hover:text-party-ink border border-party-line transition-colors ${
                  showControls ? 'pointer-events-auto' : 'pointer-events-none'
                }`}
                title={t('skipPlayback')}
              >
                <SkipForward className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
      </div>
      {karaoke && !hideVideo && currentTrack && <div className="singers">
        <span className="truncate">{t('sungBy', { name: currentTrack.singer || currentTrack.addedBy })}</span>
        {nextSinger && <span className="truncate text-party-soft">{t('nextSinger', { name: nextSinger })}</span>}
      </div>}
      {karaoke && !hideVideo && currentTrack && (
        <KaraokeLyrics key={currentTrack.id} videoId={currentTrack.videoId} title={currentTrack.title} artist={currentTrack.channelTitle}
          duration={Math.round(trackDuration || (loadedTrackId.current === trackId ? duration : 0))}
          currentTime={currentTime} isPlaying={isPlaying} readTime={readPlayerTime} />
      )}
    </div>
  );
});

HostPlayer.displayName = 'HostPlayer';
