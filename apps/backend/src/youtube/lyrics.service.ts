import { Injectable } from '@nestjs/common';
import { LRUCache } from 'lru-cache';

export interface LyricLine {
  at: number;
  text: string;
}

interface LyricsRecord {
  trackName?: string;
  artistName?: string;
  duration?: number;
  instrumental?: boolean;
  syncedLyrics?: string | null;
}

const decoration = String.raw`(?:official(?:\s+(?:music\s+video|video|mv|audio|visualizer))?|music\s+video|lyrics?(?:\s+video)?|visuali[sz]er|mv(?:\s+official)?|เนื้อเพลง|มิวสิควิดีโอ)`;
const bracketDecoration = new RegExp(`^${decoration}$`, 'iu');
const trailingDecoration = new RegExp(String.raw`(?:\s+[-–—|]\s*|\s+)${decoration}$`, 'iu');
const alternateVersion = /\b(?:karaoke|instrumental|remix|mashup|slowed|nightcore|sped\s+up)\b|คาราโอเกะ|ดนตรีล้วน/iu;
const alternatePerformance = /[\[(【「][^\])】」]*\b(?:live|cover|acoustic)\b[^\])】」]*[\])】」]|\s[-–—|]\s(?:live(?:\s+at\b.*)?|cover|acoustic)\s*$/iu;

function normalize(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

function cleanTitle(title: string): string {
  return title
    .replace(/\s*[\[(【「]([^\])】」]+)[\])】」]/gu, (part, content: string) =>
      bracketDecoration.test(content.trim()) ? '' : part)
    .replace(trailingDecoration, '')
    .trim();
}

function cleanArtist(artist: string): string {
  return artist.replace(/\s*[-–—]\s*topic$/iu, '').replace(/VEVO$/u, '').trim();
}

export function parseSyncedLyrics(value: string): LyricLine[] {
  const offset = Number(value.match(/^\s*\[offset:\s*([-+]?\d+)\]/imu)?.[1] ?? 0) / 1000;
  const lines: LyricLine[] = [];
  for (const row of value.split(/\r?\n/u)) {
    const timestamps = row.trim().match(/^(?:\[\d{1,3}:\d{2}(?:\.\d{1,3})?\])+/u)?.[0];
    if (!timestamps) continue;
    const text = row.trim().slice(timestamps.length).trim();
    for (const [, minutes, seconds] of timestamps.matchAll(/\[(\d{1,3}):(\d{2}(?:\.\d{1,3})?)\]/gu)) {
      if (Number(seconds) >= 60) continue;
      lines.push({ at: Math.max(0, Number(minutes) * 60 + Number(seconds) - offset), text });
    }
  }
  return lines.some((line) => line.text) ? lines.sort((a, b) => a.at - b.at) : [];
}

@Injectable()
export class LyricsService {
  private readonly cache = new LRUCache<string, LyricLine[]>({ max: 512 });
  private readonly inFlight = new Map<string, Promise<LyricLine[]>>();

  async getSyncedLyrics(title: string, artist: string, duration: number): Promise<LyricLine[]> {
    if (alternateVersion.test(title) || alternatePerformance.test(title)) return [];

    const track = cleanTitle(title);
    const channel = cleanArtist(artist);
    if (!normalize(track)) return [];
    const key = JSON.stringify([normalize(track), normalize(channel), duration]);
    const cached = this.cache.get(key);
    if (cached) return cached;
    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const request = this.lookup(track, channel, duration)
      .then((lines) => {
        this.cache.set(key, lines, { ttl: lines.length ? 6 * 60 * 60_000 : 15 * 60_000 });
        return lines;
      })
      .catch(() => {
        this.cache.set(key, [], { ttl: 60_000 });
        return [];
      })
      .finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, request);
    return request;
  }

  private async lookup(title: string, channel: string, duration: number): Promise<LyricLine[]> {
    const parts = title.split(/\s+(?:[-–—]|\|)\s+/u);
    const queries = parts.length === 2
      ? [
          { title: parts[1], artist: parts[0] },
          { title: parts[0], artist: parts[1] },
        ]
      : [{ title, artist: channel }];
    if (normalize(queries[1]?.artist ?? '') === normalize(channel)) queries.reverse();

    const signal = AbortSignal.timeout(4500);
    for (const query of queries) {
      if (!normalize(query.title) || !normalize(query.artist)) continue;
      const url = new URL('https://lrclib.net/api/search');
      url.searchParams.set('track_name', query.title);
      url.searchParams.set('artist_name', query.artist);
      const response = await fetch(url, { signal, headers: { 'User-Agent': 'PartyTube/1.0' } });
      if (!response.ok) throw new Error(`Lyrics provider returned ${response.status}`);
      const records: LyricsRecord[] = await response.json();
      if (!Array.isArray(records)) continue;

      const matches = records.filter((record) =>
        record && !record.instrumental &&
        typeof record.trackName === 'string' && normalize(record.trackName) === normalize(query.title) &&
        typeof record.artistName === 'string' && normalize(record.artistName) === normalize(query.artist) &&
        typeof record.duration === 'number' && Math.abs(record.duration - duration) <= 2 &&
        typeof record.syncedLyrics === 'string' && record.syncedLyrics.length <= 50_000)
        .sort((a, b) => Math.abs(a.duration! - duration) - Math.abs(b.duration! - duration));
      for (const match of matches) {
        const lines = parseSyncedLyrics(match.syncedLyrics!).filter((line) => line.at <= duration + 1);
        if (lines.some((line) => line.text)) return lines;
      }
    }
    return [];
  }
}
