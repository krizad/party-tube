'use client';

import { useEffect, useState } from 'react';
import { getSyncedLyrics, type SyncedLyricLine } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface Props {
  title: string;
  artist: string;
  duration: number;
  currentTime: number;
  isPlaying: boolean;
  readTime: () => number | undefined;
}

function lineAt(lines: SyncedLyricLine[], position: number): number {
  let index = lines.length - 1;
  while (index >= 0 && lines[index].at > position) index--;
  return index;
}

export function KaraokeLyrics({ title, artist, duration, currentTime, isPlaying, readTime }: Props) {
  const { t } = useTranslation();
  const [result, setResult] = useState<{ key: string; lines: SyncedLyricLine[] } | null>(null);
  const [active, setActive] = useState(-1);
  const key = JSON.stringify([title, artist, duration]);
  const lines = result?.key === key ? result.lines : undefined;

  useEffect(() => {
    if (duration <= 0) return;
    const controller = new AbortController();
    getSyncedLyrics(title, artist, duration, controller.signal)
      .then((lyrics) => {
        if (!controller.signal.aborted) {
          setActive(-1);
          setResult({ key, lines: lyrics });
        }
      })
      .catch(() => {
        // A lyrics lookup must never interrupt playback.
      });
    return () => controller.abort();
  }, [title, artist, duration, key]);

  useEffect(() => {
    if (isPlaying || !lines?.length) return;
    setActive(lineAt(lines, currentTime));
  }, [currentTime, isPlaying, lines]);

  useEffect(() => {
    if (!isPlaying || !lines?.length) return;
    const update = () => {
      const position = readTime();
      if (position !== undefined && Number.isFinite(position)) setActive(lineAt(lines, position));
    };
    update();
    const interval = setInterval(update, 125);
    return () => clearInterval(interval);
  }, [isPlaying, lines, readTime]);

  if (!lines?.length) return null;
  const current = lines[active]?.text;
  const next = lines.find((line, index) => index > active && Boolean(line.text))?.text;
  if (!current && !next) return null;

  return (
    <section aria-label={t('syncedLyrics')} className="mt-2 rounded-xl border border-party-line bg-party-card px-4 py-3 text-center sm:py-4">
      <p className="break-words text-xl font-semibold leading-snug text-party-accent sm:text-2xl xl:text-3xl">
        {current || '♪ ♪ ♪'}
      </p>
      {next && <p className="mt-1 break-words text-base leading-snug text-party-soft sm:text-lg">{next}</p>}
    </section>
  );
}
