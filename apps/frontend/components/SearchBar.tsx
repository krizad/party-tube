'use client';

import React, { useState, useEffect, useRef } from 'react';
import { Search, Loader2, Plus, Music2, Check } from 'lucide-react';
import { searchYouTube, getSearchSuggestions } from '@/lib/api';
import { SearchResultItem } from '@partytube/shared-types';
import Image from 'next/image';
import { toast } from 'sonner';
import { useTranslation } from '@/lib/i18n';

interface SearchBarProps {
  karaoke?: boolean;
  focusOnOpen?: boolean;
  defaultSinger?: string;
  needsApproval?: boolean;
  unavailableVideos?: ReadonlySet<string>;
  onAddSong: (item: {
    videoId: string;
    title: string;
    thumbnailUrl: string;
    channelTitle: string;
    durationSeconds: number;
    singer?: string;
  }) => void;
}

export const SearchBar: React.FC<SearchBarProps> = ({ onAddSong, karaoke, focusOnOpen, defaultSinger, needsApproval, unavailableVideos }) => {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<'all' | 'original' | 'karaoke' | 'lyrics'>('all');
  const [singer, setSinger] = useState<string>();
  const singerName = singer ?? defaultSinger ?? '';
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [isUrl, setIsUrl] = useState(false);
  const debounceRef = useRef<NodeJS.Timeout | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const checkIsUrl = (text: string) => {
    return text.includes('youtube.com') || text.includes('youtu.be');
  };

  useEffect(() => {
    const trimmed = query.trim();
    setResults([]);
    setSuggestions([]);
    setLoading(false);
    setSearched(false);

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
        if (!isDirectUrl) {
          getSearchSuggestions(trimmed, controller.signal)
            .then((suggestions) => {
              if (!controller.signal.aborted) setSuggestions(suggestions);
            })
            .catch(() => {});
        }

        const suffix = { all: '', original: 'official', karaoke: t('karaokeSearchTerm'), lyrics: t('lyricsSearchTerm') }[filter];
        const term = karaoke && !isDirectUrl && suffix ? `${trimmed} ${suffix}` : trimmed;
        const res = await searchYouTube(term, controller.signal);
        if (controller.signal.aborted) return;
        setResults(res.results || []);
        setSearched(true);

        if (isDirectUrl && res.results.length === 1) {
          toast.info(t('linkResolved'));
        }
      } catch (err: any) {
        if (err.name !== 'AbortError') {
          toast.error(err instanceof Error ? err.message : t('searchFailed'));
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
  }, [query, filter, karaoke, t]);

  const handleAdd = (video: SearchResultItem) => {
    onAddSong({
      videoId: video.videoId,
      title: video.title,
      thumbnailUrl: video.thumbnailUrl,
      channelTitle: video.channelTitle,
      durationSeconds: video.durationSeconds,
      singer: karaoke ? singerName.trim() || undefined : undefined,
    });
  };

  return (
    <div className="flex flex-col w-full">
      {/* Search Input Box */}
      <div className="relative w-full">
        <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-400">
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin text-party-neonCyan" />
          ) : (
            <Search className="h-4 w-4" />
          )}
        </div>

        <input
          type="text"
          enterKeyHint="search"
          data-initial-focus={focusOnOpen ? "" : undefined}
          aria-label={t('searchSongs')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('searchPlaceholder')}
          className="w-full pl-9 pr-14 py-2.5 bg-party-card text-white placeholder-gray-400 rounded-xl border border-party-glowBorder focus:outline-none focus:border-party-neonPurple text-xs font-medium transition-all"
        />

        {query && (
          <button
            onClick={() => {
              setQuery('');
              setSuggestions([]);
              setResults([]);
            }}
            className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-xs text-gray-400 hover:text-white"
          >
            {t('clear')}
          </button>
        )}
      </div>

      {karaoke && (
        <div className="grid grid-cols-2 gap-2 mt-2">
          <select aria-label={t('searchFilter')} value={filter}
            onChange={(event) => setFilter(event.target.value as typeof filter)}
            className="rounded-lg border border-party-glowBorder bg-party-card px-2 py-2 text-xs">
            <option value="all">{t('allSearchFilter')}</option>
            <option value="original">{t('originalFilter')}</option>
            <option value="karaoke">{t('karaokeSearchTerm')}</option>
            <option value="lyrics">{t('lyricsSearchTerm')}</option>
          </select>
          <input aria-label={t('singerName')} placeholder={t('optionalSinger')} value={singerName} maxLength={60}
            onChange={(event) => setSinger(event.target.value)}
            className="min-w-0 rounded-lg border border-party-glowBorder bg-party-card px-2 py-2 text-xs" />
        </div>
      )}

      {/* Instant Suggestions Pills */}
      {suggestions.length > 0 && !isUrl && (
        <div className="flex gap-1.5 overflow-x-auto py-2 px-0.5 scrollbar-none">
          {suggestions.slice(0, 7).map((sugg, i) => (
            <button
              key={i}
              onClick={() => setQuery(sugg)}
              className="flex-shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-party-cardHover hover:bg-party-neonPurple/20 hover:border-party-neonPurple/50 text-xs text-gray-300 hover:text-white border border-party-glowBorder/60 transition-all shadow-sm active:scale-95"
            >
              <Music2 className="w-3 h-3 text-party-neonPink flex-shrink-0" />
              <span>{sugg}</span>
            </button>
          ))}
        </div>
      )}

      {/* Direct link notice */}
      {isUrl && results.length > 0 && (
        <div className="mt-1.5 flex items-center gap-1.5 text-xs text-party-neonPink px-1">
          <Check className="h-3 w-3" /> {t('linkResolved')}
        </div>
      )}

      {searched && !loading && results.length === 0 && (
        <p role="status" className="px-1 pt-3 text-sm text-gray-300">{t('noMatchingSongs')}</p>
      )}

      {/* Search Results List */}
      {results.length > 0 && (
        <div className="mt-2.5 space-y-1.5 max-h-96 overflow-y-auto p-0.5 scrollbar-thin">
          {results.map((video) => (
            <div
              key={video.videoId}
              className="flex items-center gap-2.5 p-2 rounded-xl bg-party-card hover:bg-party-cardHover border border-party-glowBorder hover:border-party-neonPurple/40 transition-all group"
            >
              <div className="relative w-14 h-9 flex-shrink-0 rounded-md overflow-hidden bg-black">
                {video.thumbnailUrl ? (
                  <Image
                    src={video.thumbnailUrl}
                    alt={video.title}
                    fill
                    className="object-cover"
                    unoptimized
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center bg-gray-800 text-gray-400">
                    <Music2 className="h-3.5 w-3.5" />
                  </div>
                )}
                <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/80 text-[9px] font-medium text-white">
                  {video.duration}
                </span>
              </div>

              <div className="flex-1 min-w-0">
                <h4 className="text-xs font-medium text-white line-clamp-1 group-hover:text-party-neonCyan transition-colors">
                  {video.title}
                </h4>
                <p className="text-[11px] text-gray-400 truncate">{video.channelTitle}</p>
              </div>

              <button
                onClick={() => handleAdd(video)}
                disabled={unavailableVideos?.has(video.videoId)}
                className="flex min-h-11 shrink-0 items-center gap-1 rounded-lg bg-party-neonPurple px-3 text-xs font-semibold text-white hover:bg-purple-600 disabled:bg-party-cardHover disabled:text-gray-300"
              >
                {unavailableVideos?.has(video.videoId) ? (
                  <><Check className="h-3.5 w-3.5" aria-hidden="true" /> {t('alreadyQueued')}</>
                ) : (
                  <><Plus className="h-3.5 w-3.5" aria-hidden="true" /> {t(needsApproval ? 'requestSong' : 'add')}</>
                )}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
