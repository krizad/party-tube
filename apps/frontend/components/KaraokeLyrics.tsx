'use client';

import { useEffect, useState } from 'react';
import { Music2 } from 'lucide-react';
import { FastAverageColor } from 'fast-average-color';
import { getSyncedLyrics, type SyncedLyricLine } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';
import { formatDuration } from '@/lib/utils';
import { AudioVisualizer } from './AudioVisualizer';

interface Props {
  videoId?: string;
  title: string;
  artist: string;
  duration: number;
  currentTime: number;
  isPlaying: boolean;
  readTime: () => number | undefined;
  stageMode?: boolean;
  thumbnailUrl?: string;
  addedBy?: string;
  singer?: string | null;
  nextSinger?: string | null;
}

function lineAt(lines: SyncedLyricLine[], position: number): number {
  let index = lines.length - 1;
  while (index >= 0 && lines[index].at > position) index--;
  return index;
}

export function KaraokeLyrics({
  videoId,
  title,
  artist,
  duration,
  currentTime,
  isPlaying,
  readTime,
  stageMode = false,
  thumbnailUrl,
  addedBy,
  singer,
  nextSinger,
}: Props) {
  const { t } = useTranslation();
  const [result, setResult] = useState<{ key: string; lines: SyncedLyricLine[] } | null>(null);
  const [active, setActive] = useState(-1);
  const [ambientRgb, setAmbientRgb] = useState<[number, number, number] | null>(null);
  const key = JSON.stringify([videoId ?? '', title, artist, duration]);
  const lines = result?.key === key ? result.lines : undefined;

  useEffect(() => {
    if (!stageMode || !thumbnailUrl) {
      setAmbientRgb(null);
      return;
    }
    let cancelled = false;
    const fac = new FastAverageColor();
    fac
      .getColorAsync(thumbnailUrl, { algorithm: 'dominant', crossOrigin: 'anonymous' })
      .then((color) => {
        if (!cancelled && color.value.length >= 3) {
          setAmbientRgb([color.value[0], color.value[1], color.value[2]]);
        }
      })
      .catch(() => {
        if (!cancelled) setAmbientRgb(null);
      })
      .finally(() => {
        fac.destroy();
      });
    return () => {
      cancelled = true;
    };
  }, [stageMode, thumbnailUrl]);

  useEffect(() => {
    if (duration <= 0) return;
    const controller = new AbortController();
    getSyncedLyrics(title, artist, duration, controller.signal, videoId)
      .then((lyrics) => {
        if (!controller.signal.aborted) {
          setActive(-1);
          setResult({ key, lines: lyrics });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setResult({ key, lines: [] });
        }
      });
    return () => controller.abort();
  }, [videoId, title, artist, duration, key]);

  useEffect(() => {
    if (isPlaying || !lines?.length) return;
    setActive(lineAt(lines, currentTime));
  }, [currentTime, isPlaying, lines]);

  useEffect(() => {
    if (!isPlaying || !lines?.length) return;
    const update = () => {
      const position = readTime();
      if (position !== undefined && Number.isFinite(position)) {
        const nextIndex = lineAt(lines, position);
        setActive((prev) => (prev === nextIndex ? prev : nextIndex));
      }
    };
    update();
    const interval = setInterval(update, 200);
    return () => clearInterval(interval);
  }, [isPlaying, lines, readTime]);

  if (stageMode) {
    const hasLyrics = Boolean(lines && lines.length > 0);
    const prev = hasLyrics && active > 0
      ? [...lines!.slice(0, active)].reverse().find((line) => Boolean(line.text))?.text
      : undefined;
    const current = hasLyrics ? lines![active]?.text : undefined;
    const upcoming = hasLyrics
      ? lines!.slice(Math.max(0, active + 1)).filter((line) => Boolean(line.text)).slice(0, 2)
      : [];
    const progressPct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

    return (
      <div
        aria-label={t('syncedLyrics')}
        className="absolute inset-0 z-[15] flex flex-col justify-between overflow-hidden bg-party-canvas text-party-ink select-none"
      >
        {thumbnailUrl && (
          <img
            src={thumbnailUrl}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full scale-105 object-cover opacity-15 blur-lg"
          />
        )}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background: ambientRgb
              ? `radial-gradient(circle at 50% 35%, rgba(${ambientRgb[0]}, ${ambientRgb[1]}, ${ambientRgb[2]}, 0.42), rgba(18, 18, 18, 0.90) 74%)`
              : 'linear-gradient(to bottom, rgba(0,0,0,0.75), rgba(0,0,0,0.6), rgba(0,0,0,0.85))',
          }}
        />

        {/* Top track info strip */}
        <div className="relative z-10 flex items-center justify-between gap-3 px-4 pt-3 sm:px-7 sm:pt-5">
          <div className="flex min-w-0 items-center gap-3">
            {thumbnailUrl ? (
              <img
                src={thumbnailUrl}
                alt=""
                className="h-11 w-16 shrink-0 rounded-lg object-cover border border-white/15 sm:h-12 sm:w-20"
              />
            ) : (
              <div className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-party-control text-party-accent">
                <Music2 className="h-5 w-5" aria-hidden="true" />
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <AudioVisualizer isPlaying={isPlaying} />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-party-accent">
                  {t('audioOnlyBadge')}
                </span>
              </div>
              <h3 className="truncate text-sm font-bold text-white sm:text-lg">{title}</h3>
              <p className="truncate text-xs text-party-soft sm:text-sm">
                {artist}
                {singer ? ` · ${t('sungBy', { name: singer })}` : addedBy ? ` · ${t('addedBy')} ${addedBy}` : ''}
              </p>
            </div>
          </div>

          <div className="hidden shrink-0 text-right font-mono text-xs tabular-nums text-party-soft sm:block sm:text-sm">
            {formatDuration(currentTime)} / {formatDuration(duration)}
          </div>
        </div>

        {/* Center stage: Lyrics or Audio-only card */}
        <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center px-5 py-3 text-center sm:px-12">
          {hasLyrics ? (
            <div className="flex max-w-5xl flex-col items-center gap-2 sm:gap-3.5">
              {prev && (
                <p className="line-clamp-1 break-words text-sm text-white/45 sm:text-lg md:text-xl">
                  {prev}
                </p>
              )}
              <p className="break-words text-[clamp(1.35rem,6.4dvh,3.4rem)] font-bold leading-snug text-party-accent drop-shadow">
                {current || '♪ ♪ ♪'}
              </p>
              {upcoming[0] && (
                <p className="line-clamp-2 break-words text-[clamp(1rem,3.8dvh,2.1rem)] font-medium leading-snug text-white/85">
                  {upcoming[0].text}
                </p>
              )}
              {upcoming[1] && (
                <p className="hidden line-clamp-1 break-words text-[clamp(.9rem,2.8dvh,1.5rem)] text-white/45 sm:block">
                  {upcoming[1].text}
                </p>
              )}
            </div>
          ) : (
            <div className="flex max-w-xl flex-col items-center gap-3">
              {thumbnailUrl ? (
                <img
                  src={thumbnailUrl}
                  alt=""
                  className="aspect-video w-[min(36dvh,260px)] rounded-2xl border border-white/15 object-cover shadow-2xl"
                />
              ) : (
                <div className="grid h-24 w-24 place-items-center rounded-2xl bg-party-card text-party-accent">
                  <Music2 className="h-10 w-10" aria-hidden="true" />
                </div>
              )}
              <p className="line-clamp-2 text-lg font-bold text-white sm:text-2xl">{title}</p>
              <p className="text-sm text-party-soft sm:text-base">{artist}</p>
              {lines !== undefined && (
                <p className="mt-1 rounded-full bg-white/10 px-4 py-1 text-xs text-party-soft sm:text-sm">
                  {t('noLyricsAudioOnly')}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Bottom progress & next singer strip */}
        <div className="relative z-10 px-4 pb-3 sm:px-7 sm:pb-4">
          {nextSinger && (
            <p className="mb-1.5 text-right text-xs text-party-soft sm:text-sm">
              {t('nextSinger', { name: nextSinger })}
            </p>
          )}
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
            <div
              className="h-full rounded-full bg-party-accent transition-[width] duration-500"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      </div>
    );
  }

  if (!lines?.length) return null;
  const current = lines[active]?.text;
  const next = lines.find((line, index) => index > active && Boolean(line.text))?.text;

  return (
    <section
      aria-label={t('syncedLyrics')}
      className="karaoke-lyrics mt-2 flex min-h-[5.75rem] flex-col justify-center rounded-xl border border-party-line bg-party-card px-4 py-3 text-center sm:min-h-[6.5rem] sm:py-4"
    >
      <p className="line-clamp-2 break-words text-xl font-semibold leading-snug text-party-accent sm:text-2xl xl:text-3xl">
        {current || '♪ ♪ ♪'}
      </p>
      <p className="mt-1 line-clamp-1 break-words text-base leading-snug text-party-soft sm:text-lg" aria-hidden={!next}>
        {next || '\u00A0'}
      </p>
    </section>
  );
}
