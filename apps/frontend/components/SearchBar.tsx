'use client';

import React, { useState, useEffect, useRef } from 'react';
import { Search, Loader2, Plus, Music2, Check, Heart, ListMusic, Play } from 'lucide-react';
import { readList, saveList } from '@/lib/party';
import { searchYouTube, getSearchSuggestions, getYouTubePlaylist } from '@/lib/api';
import { AddQueueItemPayload, PlaylistImportResponseDto, SearchResultItem } from '@partytube/shared-types';
import Image from 'next/image';
import { toast } from 'sonner';
import { useTranslation } from '@/lib/i18n';
import { VoiceSearchButton } from './VoiceSearchButton';

function parseYouTubeLink(text: string): { playlistId: string | null; hasVideoId: boolean } {
  const trimmed = text.trim();
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    const hosts = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'];
    if (!hosts.includes(url.hostname)) return { playlistId: null, hasVideoId: false };
    const list = url.searchParams.get('list');
    const playlistId = list && /^[\w-]+$/.test(list) ? list : null;
    const segments = url.pathname.split('/').filter(Boolean);
    const videoId =
      url.hostname === 'youtu.be' && segments.length === 1
        ? segments[0]
        : url.pathname === '/watch'
          ? url.searchParams.get('v')
          : segments.length === 2 && ['shorts', 'live', 'embed'].includes(segments[0])
            ? segments[1]
            : null;
    return { playlistId, hasVideoId: Boolean(videoId && /^[\w-]{11}$/.test(videoId)) };
  } catch {
    return { playlistId: null, hasVideoId: false };
  }
}

interface SearchBarProps {
  karaoke?: boolean;
  focusOnOpen?: boolean;
  defaultSinger?: string;
  needsApproval?: boolean;
  unavailableVideos?: ReadonlySet<string>;
  requested?: ReadonlySet<string>;
  playing?: string;
  firstSong?: boolean;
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
}

export const SearchBar: React.FC<SearchBarProps> = ({ onAddSong, onQueuePlaylist, karaoke, focusOnOpen, defaultSinger, needsApproval, unavailableVideos, requested, playing, blocked, playlistBlocked, firstSong }) => {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<'all' | 'original' | 'karaoke' | 'lyrics'>(karaoke ? 'karaoke' : 'all');
  const prevKaraoke = useRef(karaoke);
  useEffect(() => {
    if (prevKaraoke.current !== karaoke) {
      prevKaraoke.current = karaoke;
      setFilter(karaoke ? 'karaoke' : 'all');
    }
  }, [karaoke]);
  const [singer, setSinger] = useState<string>();
  const singerName = singer ?? defaultSinger ?? '';
  const [favorites, setFavorites] = useState<SearchResultItem[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    setFavorites(readList<SearchResultItem>('partytube_favorites'));
    setRecent(readList<string>('partytube_searches'));
  }, []);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [detectedPlaylist, setDetectedPlaylist] = useState<PlaylistImportResponseDto | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [isUrl, setIsUrl] = useState(false);
  const [recentlyAdded, setRecentlyAdded] = useState<Set<string>>(() => new Set());
  const addedTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const [playlistQueued, setPlaylistQueued] = useState(false);
  const playlistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const debounceRef = useRef<NodeJS.Timeout | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const hasQueuePlaylist = Boolean(onQueuePlaylist);

  useEffect(() => {
    const timers = addedTimersRef.current;
    return () => {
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
  }, [detectedPlaylist?.playlistId]);

  const checkIsUrl = (text: string) => {
    return text.includes('youtube.com') || text.includes('youtu.be');
  };

  useEffect(() => {
    const trimmed = query.trim();
    setResults([]);
    setDetectedPlaylist(null);
    setSuggestions([]);
    setLoading(false);
    setSearched(false);
    setFailed(false);

    // Abort previous in-flight request
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    if (!trimmed) {
      setIsUrl(false);
      return;
    }

    const isDirectUrl = checkIsUrl(trimmed);
    setIsUrl(isDirectUrl);

    // Don't search for single characters to prevent accidental nursery rhyme / alphabet search
    if (!isDirectUrl && trimmed.length < 2) {
      return;
    }

    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }

    const delay = isDirectUrl ? 150 : 350;

    debounceRef.current = setTimeout(async () => {
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setLoading(true);
      try {
        const parsedLink = isDirectUrl ? parseYouTubeLink(trimmed) : { playlistId: null, hasVideoId: false };

        if (parsedLink.playlistId && !parsedLink.hasVideoId && hasQueuePlaylist) {
          const playlist = await getYouTubePlaylist(parsedLink.playlistId, controller.signal);
          if (controller.signal.aborted) return;
          setDetectedPlaylist(playlist);
          setResults(playlist.videos || []);
          setSearched(true);
          return;
        }

        if (!isDirectUrl) {
          getSearchSuggestions(trimmed, controller.signal)
            .then((suggestions) => {
              if (!controller.signal.aborted) setSuggestions(suggestions);
            })
            .catch(() => {});
        } else if (parsedLink.playlistId && hasQueuePlaylist) {
          getYouTubePlaylist(parsedLink.playlistId, controller.signal)
            .then((playlist) => {
              if (!controller.signal.aborted && playlist.videos.length > 0) {
                setDetectedPlaylist(playlist);
              }
            })
            .catch(() => {});
        }

        const suffix = { all: '', original: 'official', karaoke: t('karaokeSearchTerm'), lyrics: t('lyricsSearchTerm') }[filter];
        const term = karaoke && !isDirectUrl && suffix ? `${trimmed} ${suffix}` : trimmed;
        const res = await searchYouTube(term, controller.signal);
        if (controller.signal.aborted) return;
        setResults(res.results || []);
        setSearched(true);
        if (res.results.length && !isDirectUrl && trimmed.length <= 120) {
          const next = [trimmed, ...readList<string>('partytube_searches').filter(q => q !== trimmed)].slice(0, 6);
          saveList('partytube_searches', next);
          setRecent(next);
        }
      } catch (err: any) {
        if (err.name !== 'AbortError') {
          setFailed(true);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }, delay);

    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, [query, filter, karaoke, t, retry, hasQueuePlaylist]);

  const visible = query.trim() ? results : favorites;
  function favorite(video: SearchResultItem, saved: boolean) {
    const next = saved ? favorites.filter(item => item.videoId !== video.videoId) : [video, ...favorites].slice(0, 100);
    if (!saveList('partytube_favorites', next)) toast.error(t('noStorage'));
    setFavorites(next);
  }

  const handleAdd = (video: SearchResultItem) => {
    if (blocked || recentlyAdded.has(video.videoId)) return;
    const added = onAddSong({
      videoId: video.videoId,
      title: video.title,
      thumbnailUrl: video.thumbnailUrl,
      channelTitle: video.channelTitle,
      durationSeconds: video.durationSeconds,
      singer: karaoke ? singerName.trim() || undefined : undefined,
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

  return (
    <div className="flex flex-col w-full">
      {/* Search Input Box */}
      <div className="relative w-full">
        <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-party-muted">
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin text-party-soft" />
          ) : (
            <Search className="h-4 w-4" />
          )}
        </div>

        <input
          type="search"
          enterKeyHint="search"
          data-initial-focus={focusOnOpen ? "" : undefined}
          aria-label={t('searchSongs')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('searchPlaceholder')}
          className="w-full min-h-12 pl-10 pr-24 py-2.5 bg-party-canvas text-party-ink placeholder-party-muted rounded-xl border border-party-edge focus:outline-none focus:border-party-accent text-base font-medium transition-all"
        />

        <div className="absolute inset-y-0 right-1.5 flex items-center gap-1">
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setSuggestions([]);
                setResults([]);
              }}
              className="px-2 py-1 text-xs text-party-muted hover:text-party-ink"
            >
              {t('clear')}
            </button>
          )}
          <VoiceSearchButton onTranscript={(spoken) => setQuery(spoken)} />
        </div>
      </div>

      {karaoke && (
        <div className="mt-2 space-y-2">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('searchFilter')}>
            {([
              ['karaoke', 'karaokeSearchTerm'],
              ['all', 'allSearchFilter'],
              ['original', 'originalFilter'],
              ['lyrics', 'lyricsSearchTerm'],
            ] as const).map(([key, labelKey]) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
                className={`min-h-9 rounded-lg border px-3 py-1 text-xs font-medium transition-colors ${
                  filter === key
                    ? 'border-party-accent bg-party-selected text-party-accent'
                    : 'border-party-line bg-party-control text-party-soft hover:text-party-ink'
                }`}
              >
                {t(labelKey)}
              </button>
            ))}
          </div>
          <input aria-label={t('singerName')} placeholder={t('optionalSinger')} value={singerName} maxLength={60}
            onChange={(event) => setSinger(event.target.value)}
            className="field min-w-0 py-2 text-sm" />
        </div>
      )}

      {/* Instant Suggestions Pills */}
      {suggestions.length > 0 && !isUrl && (
        <div className="flex gap-1.5 overflow-x-auto py-2 px-0.5 scrollbar-none">
          {suggestions.slice(0, 7).map((sugg, i) => (
            <button
              key={i}
              onClick={() => setQuery(sugg)}
              className="flex-shrink-0 inline-flex items-center gap-1.5 min-h-11 px-2.5 py-1 rounded-lg bg-party-control hover:bg-party-hover hover:border-party-edge text-xs text-party-soft hover:text-party-ink border border-party-line transition-all active:scale-95"
            >
              <Music2 className="w-3 h-3 text-party-muted flex-shrink-0" />
              <span>{sugg}</span>
            </button>
          ))}
        </div>
      )}

      {/* Detected playlist link banner */}
      {detectedPlaylist && onQueuePlaylist && (() => {
        const queueable = detectedPlaylist.videos.filter(
          (video) =>
            video.videoId !== playing &&
            !unavailableVideos?.has(video.videoId) &&
            !requested?.has(video.videoId),
        );
        const canQueueAll = !(playlistBlocked ?? blocked) && queueable.length > 0;
        return (
          <div className="mt-2.5 flex flex-col gap-2.5 rounded-xl border border-party-accent/35 bg-party-selected/50 p-3">
            <div className="flex items-center gap-2.5">
              <ListMusic className="h-4 w-4 shrink-0 text-party-accent" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-party-ink">{detectedPlaylist.title}</p>
                <p className="text-xs text-party-soft">
                  {t('playlistLinkResolved', { count: detectedPlaylist.videos.length })}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={!canQueueAll || playlistQueued}
              onClick={() => {
                if (!canQueueAll || playlistQueued) return;
                const queued = onQueuePlaylist(
                  queueable.slice(0, 100).map((video) => ({
                    videoId: video.videoId,
                    title: video.title,
                    thumbnailUrl: video.thumbnailUrl,
                    channelTitle: video.channelTitle,
                    durationSeconds: video.durationSeconds,
                    addedBy: defaultSinger || 'Host (TV)',
                    singer: karaoke ? singerName.trim() || undefined : undefined,
                  })),
                );
                if (queued === false) return;
                setPlaylistQueued(true);
                if (playlistTimerRef.current) clearTimeout(playlistTimerRef.current);
                playlistTimerRef.current = setTimeout(() => {
                  playlistTimerRef.current = null;
                  setPlaylistQueued(false);
                }, 2500);
              }}
              className="primary w-full"
            >
              {playlistQueued ? (
                <>
                  <Check className="h-4 w-4" aria-hidden="true" />
                  {t(needsApproval ? 'waiting' : 'addedToQueue')}
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" aria-hidden="true" />
                  {t(needsApproval ? 'playlistRequestAll' : 'playlistPlayAll', { count: queueable.length })}
                </>
              )}
            </button>
          </div>
        );
      })()}

      {/* Direct link notice */}
      {isUrl && !detectedPlaylist && results.length > 0 && (
        <div className="mt-1.5 flex items-center gap-1.5 text-xs text-party-muted px-1">
          <Check className="h-3 w-3" /> {t('linkResolved')}
        </div>
      )}

      {searched && !loading && results.length === 0 && (
        <p role="status" className="px-1 pt-3 text-sm text-party-soft">{t('noMatchingSongs')}</p>
      )}

      {failed && <p role="alert" className="error mt-3">{t('searchFailed')} <button className="secondary" onClick={() => setRetry(n => n + 1)}>{t('retry')}</button></p>}
      {query.trim().length === 1 && <p className="mt-3 text-sm text-party-muted">{t('hintSearch')}</p>}
      {!query.trim() && !recent.length && !favorites.length && (
        <div className="text-center mx-auto max-w-sm py-8 px-4">
          <Heart className="mx-auto mb-3 text-party-muted" size={24} aria-hidden="true" />
          <h3 className="font-semibold">{t(firstSong ? 'firstSong' : 'favorites')}</h3>
          <p className="mt-2 text-sm text-party-soft leading-relaxed">{t('tip')}</p>
          {needsApproval && <p className="mt-2 text-sm text-party-soft">{t('approvalHint')}</p>}
        </div>
      )}
      {!query.trim() && recent.length > 0 && <>
        <div className="flex items-center justify-between mt-3 text-sm">
          <h3>{t('recentSearch')}</h3>
          <button className="icon-btn" onClick={() => { setRecent([]); saveList('partytube_searches', []); }}>{t('clear')}</button>
        </div>
        <div className="flex gap-2 overflow-x-auto pb-2">{recent.map(q =>
          <button key={q} className="secondary max-w-[80%] shrink-0" onClick={() => setQuery(q)}><span className="truncate">{q}</span></button>)}</div>
      </>}
      {!query.trim() && favorites.length > 0 && <h3 className="mt-4 font-semibold">{t('favorites')}</h3>}
      {visible.length > 0 && (
        <div className="song-results">
          {visible.map(video => {
            const saved = favorites.some(item => item.videoId === video.videoId);
            const status = requested?.has(video.videoId)
              ? 'waiting'
              : unavailableVideos?.has(video.videoId)
                ? 'alreadyQueued'
                : video.videoId === playing
                  ? 'nowPlaying'
                  : recentlyAdded.has(video.videoId)
                    ? (needsApproval ? 'waiting' : 'addedToQueue')
                    : undefined;
            return <div key={video.videoId} className="result">
              <div className="artwork">
                {video.thumbnailUrl ? <Image src={video.thumbnailUrl} alt="" fill className="object-cover" unoptimized /> : <Music2 size={19} />}
                <span>{video.duration}</span>
              </div>
              <div className="min-w-0">
                <h4 className="text-sm font-medium line-clamp-2 break-words">{video.title}</h4>
                <p className="text-xs text-party-muted truncate">{video.channelTitle}</p>
              </div>
              <div className="actions">
                <button className="icon-btn" aria-pressed={saved} aria-label={t(saved ? 'unsaveFav' : 'saveFav') + ' ' + video.title}
                  onClick={() => favorite(video, saved)}>
                  <Heart size={19} className={saved ? 'text-party-accent fill-current' : ''} />
                </button>
                <button className={status ? 'secondary song-status' : 'secondary'} disabled={Boolean(status || blocked)} onClick={() => handleAdd(video)}>
                  {status ? <Check size={15} /> : <Plus size={16} className="text-party-accent" />}
                  {t(status ?? (needsApproval ? 'requestSong' : 'add'))}
                </button>
              </div>
            </div>;
          })}
        </div>
      )}
    </div>
  );
};
