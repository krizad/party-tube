import { Injectable, Optional } from '@nestjs/common';
import { LRUCache } from 'lru-cache';
import { YoutubeService } from './youtube.service';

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

const decoration = String.raw`(?:official(?:\s+(?:music\s+video|lyric(?:s)?\s+video|video|mv|audio|visualizer))?|music\s+video|lyric(?:s)?(?:\s+video)?|visuali[sz]er|mv(?:\s+official)?|full\s+(?:song|audio|mv)|4k|hd|audio|เนื้อเพลง|มิวสิควิดีโอ|ออฟฟิเชียล)`;
const bracketDecoration = new RegExp(`^(?:${decoration}|prod\\.?\\s+by\\b.*)$`, 'iu');
const trailingDecoration = new RegExp(String.raw`(?:\s+[-–—|]\s*|\s+)${decoration}$`, 'iu');
const featuringTag = /\s*(?:[\[(【「]\s*(?:feat\.?|ft\.?|featuring)\b[^\])】」]*[\])】」]|\b(?:feat\.?|ft\.?|featuring)\s+.+$)/iu;
const parenthetical = /\s*[\[(【「]([^\])】」]+)[\])】」]/gu;
const alternateVersion = /\b(?:karaoke|instrumental|remix|mashup|slowed|nightcore|sped\s+up)\b|คาราโอเกะ|ดนตรีล้วน/iu;
const alternatePerformance = /[\[(【「][^\])】」]*\b(?:live|cover|acoustic)\b[^\])】」]*[\])】」]|\s[-–—|]\s(?:live(?:\s+at\b.*)?|cover|acoustic)\s*$/iu;

const MAX_DURATION_DIFF_SECONDS = 8;

function normalize(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

function cleanTitle(title: string): string {
  let cleaned = title
    .replace(parenthetical, (part, content: string) =>
      bracketDecoration.test(content.trim()) ? '' : part)
    .trim();
  // Strip repeated trailing decorations like " - Official MV | 4K"
  for (let i = 0; i < 3; i++) {
    const next = cleaned.replace(trailingDecoration, '').trim();
    if (next === cleaned) break;
    cleaned = next;
  }
  return cleaned;
}

function stripSubtitles(value: string): string {
  return value
    .replace(featuringTag, '')
    .replace(parenthetical, '')
    .trim();
}

function cleanArtist(artist: string): string {
  return artist
    .replace(/\s*[-–—]\s*topic$/iu, '')
    .replace(/\s*official$/iu, '')
    .replace(/VEVO$/u, '')
    .trim();
}

function primaryArtists(artist: string): string[] {
  return artist
    .split(/\s*(?:,|&|\/|\bx\b|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b)\s*/iu)
    .map(normalize)
    .filter(Boolean);
}

function artistMatches(recordArtist: string, queryArtist: string): boolean {
  const normRecord = normalize(recordArtist);
  const normQuery = normalize(queryArtist);
  if (!normRecord || !normQuery) return false;
  if (normRecord === normQuery) return true;
  const recordParts = primaryArtists(recordArtist);
  const queryParts = primaryArtists(queryArtist);
  return recordParts.some((part) => queryParts.includes(part));
}

function titleMatches(recordTrack: string, queryTitle: string): boolean {
  const normRecord = normalize(recordTrack);
  const normQuery = normalize(queryTitle);
  if (!normRecord || !normQuery) return false;
  if (normRecord === normQuery) return true;
  const strippedRecord = normalize(stripSubtitles(recordTrack));
  const strippedQuery = normalize(stripSubtitles(queryTitle));
  return Boolean(strippedRecord && strippedQuery && strippedRecord === strippedQuery);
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

  constructor(@Optional() private readonly youtubeService?: YoutubeService) {}

  async getSyncedLyrics(title: string, artist: string, duration: number, videoId?: string): Promise<LyricLine[]> {
    if (alternateVersion.test(title) || alternatePerformance.test(title)) return [];

    const track = cleanTitle(title);
    const channel = cleanArtist(artist);
    if (!normalize(track)) return [];
    const validVideoId = typeof videoId === 'string' && /^[\w-]{11}$/.test(videoId) ? videoId : undefined;
    const key = JSON.stringify([normalize(track), normalize(channel), duration, validVideoId ?? '']);
    const cached = this.cache.get(key);
    if (cached) return cached;
    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const request = this.lookup(track, channel, duration)
      .then(async (lines) => {
        if (lines.length > 0) return lines;
        if (validVideoId && this.youtubeService) {
          return this.youtubeService.getManualCaptions(validVideoId);
        }
        return [];
      })
      .then((lines) => {
        this.cache.set(key, lines, { ttl: lines.length ? 6 * 60 * 60_000 : 15 * 60_000 });
        return lines;
      })
      .catch(async () => {
        if (validVideoId && this.youtubeService) {
          const fallback = await this.youtubeService.getManualCaptions(validVideoId).catch(() => []);
          if (fallback.length > 0) {
            this.cache.set(key, fallback, { ttl: 6 * 60 * 60_000 });
            return fallback;
          }
        }
        this.cache.set(key, [], { ttl: 60_000 });
        return [];
      })
      .finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, request);
    return request;
  }

  private buildQueries(title: string, channel: string): Array<{ title: string; artist: string }> {
    const rawParts = title
      .split(/\s+(?:[-–—]|\|)\s+/u)
      .map((part) => cleanTitle(part))
      .filter((part) => Boolean(normalize(part)) && !bracketDecoration.test(part.trim()));

    // Drop trailing channel/label name when titles look like "Song - Artist | Record Label"
    const normChannel = normalize(channel);
    const parts = rawParts.length >= 3 && normChannel && normalize(rawParts[rawParts.length - 1]) === normChannel
      ? rawParts.slice(0, -1)
      : rawParts;

    const base: Array<{ title: string; artist: string }> = parts.length === 2
      ? [
          { title: parts[1], artist: parts[0] },
          { title: parts[0], artist: parts[1] },
        ]
      : [{ title: parts[0] ?? title, artist: channel }];

    if (base.length === 2 && normChannel && artistMatches(base[1].artist, channel)) {
      base.reverse();
    }

    const seen = new Set<string>();
    const expanded: Array<{ title: string; artist: string }> = [];
    const pushUnique = (q: { title: string; artist: string }) => {
      const k = `${normalize(q.title)}::${normalize(q.artist)}`;
      if (!normalize(q.title) || !normalize(q.artist) || seen.has(k)) return;
      seen.add(k);
      expanded.push(q);
    };

    for (const q of base) {
      pushUnique(q);
      const strippedTitle = stripSubtitles(q.title);
      const primaryArtist = q.artist.replace(featuringTag, '').trim();
      if (strippedTitle && strippedTitle !== q.title) {
        pushUnique({ title: strippedTitle, artist: primaryArtist || q.artist });
      }
      if (primaryArtist && primaryArtist !== q.artist) {
        pushUnique({ title: strippedTitle || q.title, artist: primaryArtist });
      }
    }

    return expanded;
  }

  private async lookup(title: string, channel: string, duration: number): Promise<LyricLine[]> {
    const queries = this.buildQueries(title, channel);
    const signal = AbortSignal.timeout(5000);

    for (const query of queries) {
      const url = new URL('https://lrclib.net/api/search');
      url.searchParams.set('track_name', query.title);
      url.searchParams.set('artist_name', query.artist);
      const response = await fetch(url, { signal, headers: { 'User-Agent': 'PartyTube/1.0' } });
      if (!response.ok) throw new Error(`Lyrics provider returned ${response.status}`);
      const records: LyricsRecord[] = await response.json();
      if (!Array.isArray(records)) continue;

      const matches = records.filter((record) =>
        record && !record.instrumental &&
        typeof record.trackName === 'string' && titleMatches(record.trackName, query.title) &&
        typeof record.artistName === 'string' && artistMatches(record.artistName, query.artist) &&
        typeof record.duration === 'number' && Math.abs(record.duration - duration) <= MAX_DURATION_DIFF_SECONDS &&
        typeof record.syncedLyrics === 'string' && record.syncedLyrics.length <= 50_000)
        .sort((a, b) => {
          const exactA = normalize(a.trackName!) === normalize(query.title) && normalize(a.artistName!) === normalize(query.artist) ? 0 : 1;
          const exactB = normalize(b.trackName!) === normalize(query.title) && normalize(b.artistName!) === normalize(query.artist) ? 0 : 1;
          if (exactA !== exactB) return exactA - exactB;
          return Math.abs(a.duration! - duration) - Math.abs(b.duration! - duration);
        });
      for (const match of matches) {
        const lines = parseSyncedLyrics(match.syncedLyrics!).filter((line) => line.at <= duration + MAX_DURATION_DIFF_SECONDS);
        if (lines.some((line) => line.text)) return lines;
      }
    }
    return [];
  }
}
