'use client';

import React, { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Disc3,
  ListMusic,
  Loader2,
  Music2,
  Play,
  Plus,
  Search,
} from 'lucide-react';
import type {
  AddQueueItemPayload,
  PlaylistImportResponseDto,
  PlaylistSearchItem,
  SearchResultItem,
} from '@partytube/shared-types';
import { getYouTubePlaylist, searchYouTubePlaylists } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';
import { toast } from 'sonner';
import { VoiceSearchButton } from './VoiceSearchButton';

interface YouTubePlaylistSearchProps {
  isHost?: boolean;
  karaoke?: boolean;
  defaultSinger?: string;
  needsApproval?: boolean;
  unavailableVideos?: ReadonlySet<string>;
  requested?: ReadonlySet<string>;
  playing?: string;
  blocked?: boolean;
  playlistBlocked?: boolean;
  onAddSong: (item: {
    videoId: string;
    title: string;
    thumbnailUrl: string;
    channelTitle: string;
    durationSeconds: number;
    singer?: string;
  }) => boolean | void;
  onQueuePlaylist?: (tracks: Omit<AddQueueItemPayload, 'roomCode'>[]) => boolean | void;
  onStartAutoDj?: (name: string, tracks: Omit<AddQueueItemPayload, 'roomCode'>[]) => void;
}

const STARTER_QUERIES = {
  th: ['เพลงไทยฮิต', 'รวมเพลงยุค 90', 'คาราโอเกะฮิต', 'เพลงปาร์ตี้แดนซ์'],
  en: ['Top Pop Hits', '90s Classics', 'Karaoke Party Hits', 'Chill Lounge Mix'],
} as const;

export function YouTubePlaylistSearch({
  isHost = false,
  karaoke = false,
  defaultSinger,
  needsApproval = false,
  unavailableVideos,
  requested,
  playing,
  blocked = false,
  playlistBlocked,
  onAddSong,
  onQueuePlaylist,
  onStartAutoDj,
}: YouTubePlaylistSearchProps) {
  const canQueuePlaylist = !(playlistBlocked ?? blocked);
  const { t, language } = useTranslation();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaylistSearchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  const [selected, setSelected] = useState<PlaylistImportResponseDto | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState(false);
  const [quickAddingId, setQuickAddingId] = useState<string | null>(null);
  const [recentlyAdded, setRecentlyAdded] = useState<Set<string>>(() => new Set());
  const addedTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const [playlistQueued, setPlaylistQueued] = useState(false);
  const playlistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const debounceRef = useRef<NodeJS.Timeout | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);

  const openPlaylist = async (playlistId: string) => {
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;
    setLoadingDetail(true);
    setDetailError(false);
    try {
      const detail = await getYouTubePlaylist(playlistId, controller.signal);
      if (controller.signal.aborted) return;
      setSelected(detail);
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setDetailError(true);
        toast.error(t('playlistLoadFailed'));
      }
    } finally {
      if (!controller.signal.aborted) setLoadingDetail(false);
    }
  };

  useEffect(() => {
    const trimmed = query.trim();
    setResults([]);
    setSearched(false);
    setFailed(false);
    setLoading(false);

    searchAbortRef.current?.abort();
    searchAbortRef.current = null;

    if (!trimmed) return;
    const isUrl = trimmed.includes('youtube.com') || trimmed.includes('youtu.be') || trimmed.includes('list=');
    if (!isUrl && trimmed.length < 2) return;

    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      const controller = new AbortController();
      searchAbortRef.current = controller;
      setLoading(true);
      try {
        const res = await searchYouTubePlaylists(trimmed, controller.signal);
        if (controller.signal.aborted) return;
        setResults(res.results || []);
        setSearched(true);
        // When the user pastes a direct playlist URL, open its tracks automatically.
        if (isUrl && res.results.length === 1) {
          void openPlaylist(res.results[0].playlistId);
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') setFailed(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, isUrl ? 150 : 350);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      searchAbortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, retry]);

  useEffect(() => {
    const timers = addedTimersRef.current;
    return () => {
      detailAbortRef.current?.abort();
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
      if (playlistTimerRef.current) clearTimeout(playlistTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (playlistTimerRef.current) {
      clearTimeout(playlistTimerRef.current);
      playlistTimerRef.current = null;
    }
    setPlaylistQueued(false);
  }, [selected?.playlistId]);

  const handleAddSong = (video: SearchResultItem) => {
    if (blocked || recentlyAdded.has(video.videoId)) return;
    const added = onAddSong({
      videoId: video.videoId,
      title: video.title,
      thumbnailUrl: video.thumbnailUrl,
      channelTitle: video.channelTitle,
      durationSeconds: video.durationSeconds,
      singer: karaoke ? defaultSinger?.trim() || undefined : undefined,
    });
    if (added === false) return;
    setRecentlyAdded((prev) => {
      const next = new Set(prev);
      next.add(video.videoId);
      return next;
    });
    const prevTimer = addedTimersRef.current.get(video.videoId);
    if (prevTimer) clearTimeout(prevTimer);
    const timer = setTimeout(() => {
      addedTimersRef.current.delete(video.videoId);
      setRecentlyAdded((prev) => {
        if (!prev.has(video.videoId)) return prev;
        const next = new Set(prev);
        next.delete(video.videoId);
        return next;
      });
    }, 2500);
    addedTimersRef.current.set(video.videoId, timer);
  };

  const toQueueTracks = (videos: SearchResultItem[]): Omit<AddQueueItemPayload, 'roomCode'>[] =>
    videos.slice(0, 100).map((video) => ({
      videoId: video.videoId,
      title: video.title,
      thumbnailUrl: video.thumbnailUrl,
      channelTitle: video.channelTitle,
      durationSeconds: video.durationSeconds,
      addedBy: isHost ? 'Host (TV)' : defaultSinger || 'Party Guest',
      singer: karaoke ? defaultSinger?.trim() || undefined : undefined,
    }));

  const filterQueueable = (videos: SearchResultItem[]) =>
    videos.filter(
      (video) =>
        video.videoId !== playing &&
        !unavailableVideos?.has(video.videoId) &&
        !requested?.has(video.videoId),
    );

  const quickAddPlaylist = async (playlistId: string) => {
    if (!onQueuePlaylist || !canQueuePlaylist || quickAddingId) return;
    setQuickAddingId(playlistId);
    try {
      const detail = await getYouTubePlaylist(playlistId);
      const queueable = filterQueueable(detail.videos);
      if (detail.videos.length === 0) {
        toast.info(t('playlistEmpty'));
        return;
      }
      if (queueable.length === 0) {
        toast.info(t('playlistAlreadyQueued'));
        return;
      }
      onQueuePlaylist(toQueueTracks(queueable));
    } catch {
      toast.error(t('playlistLoadFailed'));
    } finally {
      setQuickAddingId(null);
    }
  };

  if (loadingDetail) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-12 text-sm text-party-soft">
        <Loader2 className="h-6 w-6 animate-spin text-party-accent" />
        <span>{t('tvConnecting')}</span>
      </div>
    );
  }

  if (selected) {
    const queueableVideos = filterQueueable(selected.videos);

    return (
      <div className="flex flex-col gap-3">
        <button
          type="button"
          onClick={() => setSelected(null)}
          className="flex min-h-10 w-fit items-center gap-1.5 rounded-lg px-2 text-sm text-party-soft hover:bg-party-control hover:text-party-ink"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {t('playlistBack')}
        </button>

        <div className="flex items-start gap-3 rounded-xl border border-party-line bg-party-canvas p-3">
          <div className="artwork !h-16 !w-24">
            {selected.thumbnailUrl ? (
              <Image src={selected.thumbnailUrl} alt="" fill className="object-cover" unoptimized />
            ) : (
              <ListMusic className="h-6 w-6 text-party-accent" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="line-clamp-2 font-semibold text-party-ink">{selected.title}</h3>
            <p className="mt-0.5 truncate text-xs text-party-soft">
              {selected.channelTitle || 'YouTube'} · {t('playlistTracksCount', { count: selected.videos.length })}
            </p>
          </div>
        </div>

        {selected.videos.length > 0 && (onQueuePlaylist || (isHost && onStartAutoDj)) && (
          <div className="flex flex-wrap gap-2">
            {onQueuePlaylist && (
              <button
                type="button"
                disabled={!canQueuePlaylist || queueableVideos.length === 0 || playlistQueued}
                onClick={() => {
                  if (!canQueuePlaylist || queueableVideos.length === 0 || playlistQueued) return;
                  const queued = onQueuePlaylist(toQueueTracks(queueableVideos));
                  if (queued === false) return;
                  setPlaylistQueued(true);
                  if (playlistTimerRef.current) clearTimeout(playlistTimerRef.current);
                  playlistTimerRef.current = setTimeout(() => {
                    playlistTimerRef.current = null;
                    setPlaylistQueued(false);
                  }, 2500);
                }}
                className="primary flex-1"
              >
                {playlistQueued ? (
                  <>
                    <Check className="h-4 w-4" aria-hidden="true" />
                    {t(needsApproval && !isHost ? 'waiting' : 'addedToQueue')}
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4" aria-hidden="true" />
                    {t(needsApproval && !isHost ? 'playlistRequestAll' : 'playlistPlayAll', { count: queueableVideos.length })}
                  </>
                )}
              </button>
            )}
            {isHost && onStartAutoDj && (
              <button
                type="button"
                disabled={!canQueuePlaylist}
                onClick={() => {
                  onStartAutoDj(selected.title, toQueueTracks(selected.videos));
                  toast.success(t('playlistAutoDjStarted', { title: selected.title }));
                }}
                className="secondary flex-1"
              >
                <Disc3 className="h-4 w-4 text-party-accent" aria-hidden="true" />
                {t('playlistUseAutoDj')}
              </button>
            )}
          </div>
        )}

        {!isHost && selected.videos.length > 0 && (
          <p className="text-xs text-party-soft">{t('playlistGuestHint')}</p>
        )}

        {selected.videos.length === 0 ? (
          <p className="py-6 text-center text-sm text-party-soft">{t('playlistEmpty')}</p>
        ) : (
          <div className="song-results max-h-[55vh] overflow-y-auto pr-1">
            {selected.videos.map((video) => {
              const status = requested?.has(video.videoId)
                ? 'waiting'
                : unavailableVideos?.has(video.videoId)
                  ? 'alreadyQueued'
                  : video.videoId === playing
                    ? 'nowPlaying'
                    : recentlyAdded.has(video.videoId)
                      ? (needsApproval && !isHost ? 'waiting' : 'addedToQueue')
                      : undefined;
              return (
                <div key={video.videoId} className="result">
                  <div className="artwork">
                    {video.thumbnailUrl ? (
                      <Image src={video.thumbnailUrl} alt="" fill className="object-cover" unoptimized />
                    ) : (
                      <Music2 size={19} />
                    )}
                    <span>{video.duration}</span>
                  </div>
                  <div className="min-w-0">
                    <h4 className="line-clamp-2 break-words text-sm font-medium">{video.title}</h4>
                    <p className="truncate text-xs text-party-muted">{video.channelTitle}</p>
                  </div>
                  <div className="actions">
                    <button
                      type="button"
                      className={status ? 'secondary song-status' : 'secondary'}
                      disabled={Boolean(status || blocked)}
                      onClick={() => handleAddSong(video)}
                    >
                      {status ? <Check size={15} /> : <Plus size={16} className="text-party-accent" />}
                      {t(status ?? (needsApproval ? 'requestSong' : 'add'))}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex w-full flex-col">
      <div className="relative w-full">
        <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-party-muted">
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin text-party-soft" />
          ) : (
            <Search className="h-4 w-4" />
          )}
        </div>

        <input
          type="search"
          enterKeyHint="search"
          aria-label={t('ytPlaylistsTitle')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('playlistSearchPlaceholder')}
          className="min-h-12 w-full rounded-xl border border-party-edge bg-party-canvas py-2.5 pl-10 pr-24 text-base font-medium text-party-ink placeholder-party-muted transition-all focus:border-party-accent focus:outline-none"
        />

        <div className="absolute inset-y-0 right-1.5 flex items-center gap-1">
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setResults([]);
                setSearched(false);
              }}
              className="px-2 py-1 text-xs text-party-muted hover:text-party-ink"
            >
              {t('clear')}
            </button>
          )}
          <VoiceSearchButton onTranscript={(spoken) => setQuery(spoken)} />
        </div>
      </div>

      {!query.trim() && (
        <div className="mt-4 space-y-3">
          <p className="text-xs text-party-soft">{t('playlistSearchHint')}</p>
          <div className="flex flex-wrap gap-2">
            {STARTER_QUERIES[language].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setQuery(preset)}
                className="secondary !min-h-9 !px-3 !py-1.5 text-xs"
              >
                <ListMusic className="h-3.5 w-3.5 text-party-accent" aria-hidden="true" />
                {preset}
              </button>
            ))}
          </div>
        </div>
      )}

      {failed && (
        <p role="alert" className="error mt-3">
          {t('playlistSearchFailed')}{' '}
          <button type="button" className="secondary" onClick={() => setRetry((n) => n + 1)}>
            {t('retry')}
          </button>
        </p>
      )}
      {detailError && !loadingDetail && (
        <p role="alert" className="error mt-3">{t('playlistLoadFailed')}</p>
      )}
      {searched && !loading && results.length === 0 && (
        <p role="status" className="px-1 pt-3 text-sm text-party-soft">{t('playlistSearchEmpty')}</p>
      )}

      {results.length > 0 && (
        <div className="mt-2 max-h-[55vh] overflow-y-auto pr-1">
          {results.map((playlist) => {
            const isAdding = quickAddingId === playlist.playlistId;
            return (
              <div
                key={playlist.playlistId}
                className="flex items-center gap-2 border-b border-party-line py-2.5"
              >
                <button
                  type="button"
                  onClick={() => void openPlaylist(playlist.playlistId)}
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-lg py-0.5 text-left transition-colors hover:bg-party-control/60"
                >
                  <div className="artwork !h-14 !w-24">
                    {playlist.thumbnailUrl ? (
                      <Image src={playlist.thumbnailUrl} alt="" fill className="object-cover" unoptimized />
                    ) : (
                      <ListMusic className="h-5 w-5 text-party-accent" />
                    )}
                    {playlist.videoCountText && <span>{playlist.videoCountText}</span>}
                  </div>
                  <div className="min-w-0 flex-1">
                    <h4 className="line-clamp-2 break-words text-sm font-semibold text-party-ink">
                      {playlist.title}
                    </h4>
                    <p className="mt-0.5 truncate text-xs text-party-muted">{playlist.channelTitle}</p>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-party-muted" aria-hidden="true" />
                </button>
                {onQueuePlaylist && (
                  <button
                    type="button"
                    disabled={!canQueuePlaylist || quickAddingId !== null}
                    onClick={() => void quickAddPlaylist(playlist.playlistId)}
                    className="secondary shrink-0 !min-h-10 !px-2.5 text-xs"
                  >
                    {isAdding ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-party-accent" aria-hidden="true" />
                    ) : (
                      <Plus className="h-3.5 w-3.5 text-party-accent" aria-hidden="true" />
                    )}
                    {t('playlistQuickAdd')}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
