import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Innertube, UniversalCache } from 'youtubei.js';
import { LRUCache } from 'lru-cache';
import {
  PlaylistImportResponseDto,
  PlaylistSearchItem,
  SearchPlaylistResponseDto,
  SearchResultItem,
  SkipSegment,
} from '@partytube/shared-types';
import * as https from 'node:https';

@Injectable()
export class YoutubeService {
  private readonly logger = new Logger(YoutubeService.name);
  private innertube: Innertube | null = null;
  private readonly cache: LRUCache<string, SearchResultItem[]>;
  private readonly playlistSearchCache: LRUCache<string, PlaylistSearchItem[]>;
  private readonly playlistDetailCache: LRUCache<string, PlaylistImportResponseDto>;
  private readonly captionCache: LRUCache<string, Array<{ at: number; text: string }>>;
  private readonly segmentCache: LRUCache<string, SkipSegment[]>;
  private readonly suggestionCache: LRUCache<string, string[]>;

  constructor() {
    this.cache = new LRUCache<string, SearchResultItem[]>({
      max: 500,
      ttl: 1000 * 60 * 15, // 15 minutes TTL
    });
    this.playlistSearchCache = new LRUCache<string, PlaylistSearchItem[]>({
      max: 300,
      ttl: 1000 * 60 * 15,
    });
    this.playlistDetailCache = new LRUCache<string, PlaylistImportResponseDto>({
      max: 200,
      ttl: 1000 * 60 * 15,
    });
    this.captionCache = new LRUCache<string, Array<{ at: number; text: string }>>({
      max: 300,
      ttl: 1000 * 60 * 60 * 6,
    });
    this.segmentCache = new LRUCache<string, SkipSegment[]>({
      max: 500,
      ttl: 1000 * 60 * 60 * 6,
    });
    this.suggestionCache = new LRUCache<string, string[]>({
      max: 500,
      ttl: 1000 * 60 * 30, // 30 minutes TTL
    });
  }

  private async getInnertubeClient(): Promise<Innertube> {
    if (this.innertube) return this.innertube;

    try {
      this.innertube = await Innertube.create({
        cache: new UniversalCache(false),
        generate_session_locally: true,
        location: 'TH',
        lang: 'th',
      });
      this.logger.log('🎉 YouTube InnerTube (youtubei.js) client initialized successfully!');
      return this.innertube;
    } catch (err: any) {
      this.logger.error(`Error initializing Innertube: ${err.message}`);
      throw err;
    }
  }

  private parseYoutubeUrl(input: string): URL | null {
    const trimmed = input.trim();
    try {
      const url = new URL(/^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
      const supportedHosts = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'];
      return supportedHosts.includes(url.hostname) ? url : null;
    } catch {
      return null;
    }
  }

  isYoutubeUrl(input: string): boolean {
    return this.parseYoutubeUrl(input) !== null;
  }

  extractPlaylistId(input: string): string | null {
    const id = this.parseYoutubeUrl(input)?.searchParams.get('list');
    return id && /^[\w-]+$/.test(id) ? id : null;
  }

  extractVideoId(input: string): string | null {
    const trimmed = input.trim();
    if (/^[\w-]{11}$/.test(trimmed)) return trimmed;

    const url = this.parseYoutubeUrl(trimmed);
    if (!url) return null;
    const segments = url.pathname.split('/').filter(Boolean);
    const id = url.hostname === 'youtu.be' && segments.length === 1 ? segments[0]
      : url.pathname === '/watch' ? url.searchParams.get('v')
      : segments.length === 2 && ['shorts', 'live', 'embed'].includes(segments[0]) ? segments[1]
      : null;
    return id && /^[\w-]{11}$/.test(id) ? id : null;
  }

  parseDurationToSeconds(duration: string | number | undefined): number {
    if (typeof duration === 'number') {
      return Number.isFinite(duration) && duration >= 0 ? Math.floor(duration) : 0;
    }
    if (!duration || typeof duration !== 'string') {
      return 0;
    }

    const text = duration.trim();
    if (!/^\d+(?::\d{2}){0,2}$/.test(text)) return 0;
    const parts = text.split(':').map(Number);
    if (parts.slice(1).some((part) => part >= 60)) return 0;

    if (parts.length === 3) {
      return parts[0] * 3600 + parts[1] * 60 + parts[2];
    } else if (parts.length === 2) {
      return parts[0] * 60 + parts[1];
    } else if (parts.length === 1) {
      return parts[0];
    }
    return 0;
  }

  async resolveVideoById(videoId: string): Promise<SearchResultItem[]> {
    if (!/^[\w-]{11}$/.test(videoId)) throw new BadRequestException('Invalid YouTube video ID');
    const cached = this.cache.get(`video:${videoId}`);
    if (cached) return cached;

    // A player response can be successful but contain no metadata. Search also
    // returns durations. Only use the exact ID, never a similarly named video.
    try {
      const { results } = await this.search(`"${videoId}"`);
      const exact = results.find(item => item.videoId === videoId && item.title !== 'Untitled');
      if (exact) {
        this.cache.set(`video:${videoId}`, [exact]);
        return [exact];
      }
    } catch {
      // Unlisted videos and search outages can still use the watch page.
    }

    try {
      const yt = await this.getInnertubeClient();
      const info = await yt.getInfo(videoId);
      const basicInfo = info.basic_info;
      if (!basicInfo.title) throw new Error('Missing video title');

      const item: SearchResultItem = {
        videoId: videoId,
        title: basicInfo.title,
        thumbnailUrl: basicInfo.thumbnail?.[0]?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        channelTitle: basicInfo.author || 'YouTube Channel',
        duration: basicInfo.duration ? `${Math.floor(basicInfo.duration / 60)}:${(basicInfo.duration % 60).toString().padStart(2, '0')}` : '0:00',
        durationSeconds: basicInfo.duration || 0,
        url: `https://www.youtube.com/watch?v=${videoId}`,
      };

      const result = [item];
      this.cache.set(`video:${videoId}`, result);
      return result;
    } catch (err: any) {
      this.logger.warn(`Could not resolve video metadata for ${videoId}: ${err.message}. Using fallback.`);
      const fallbackItem: SearchResultItem = {
        videoId: videoId,
        title: `YouTube Video (${videoId})`,
        thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        channelTitle: 'YouTube',
        duration: '0:00',
        durationSeconds: 0,
        url: `https://www.youtube.com/watch?v=${videoId}`,
      };
      return [fallbackItem];
    }
  }

  async search(query: string): Promise<{ query: string; results: SearchResultItem[]; cached: boolean }> {
    const trimmedQuery = query.trim();
    if (!trimmedQuery) {
      return { query: '', results: [], cached: false };
    }

    const videoId = this.extractVideoId(trimmedQuery);
    if (videoId) {
      const results = await this.resolveVideoById(videoId);
      return { query: trimmedQuery, results, cached: false };
    }
    if (this.isYoutubeUrl(trimmedQuery)) {
      throw new BadRequestException('Paste a link to an individual YouTube video');
    }

    const cacheKey = `search:${trimmedQuery.toLowerCase()}`;
    const cached = this.cache.get(cacheKey);
    if (cached) {
      return { query: trimmedQuery, results: cached, cached: true };
    }

    try {
      const yt = await this.getInnertubeClient();
      const searchResponse = await yt.search(trimmedQuery, { type: 'video' });
      
      // Prioritize direct search results to avoid extraneous shelf/promoted/sidebar videos
      let rawVideos: any[] = [];
      if (searchResponse.results && searchResponse.results.length > 0) {
        rawVideos = searchResponse.results.filter((item: any) =>
          item.type === 'Video' || item.type === 'CompactVideo' || item.type === 'GridVideo'
        );
      }
      if (rawVideos.length === 0 && searchResponse.videos) {
        rawVideos = searchResponse.videos;
      }

      const formattedResults: SearchResultItem[] = rawVideos.map((video: any) => {
        const title = typeof video.title === 'object' ? video.title?.text || '' : String(video.title || '');
        const channel = typeof video.author === 'object' ? video.author?.name || '' : String(video.author || '');
        const durationText = typeof video.duration === 'object' ? video.duration?.text || '' : String(video.duration || '');
        const durationSec = typeof video.duration === 'object' && video.duration?.seconds ? video.duration.seconds : this.parseDurationToSeconds(durationText);
        const thumbUrl = video.thumbnails?.[0]?.url || (video.id ? `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg` : '');

        return {
          videoId: video.id || '',
          title: title || 'Untitled',
          thumbnailUrl: thumbUrl,
          channelTitle: channel || 'Unknown Artist',
          duration: durationText || '0:00',
          durationSeconds: durationSec,
          url: `https://www.youtube.com/watch?v=${video.id}`,
        };
      }).filter((v: SearchResultItem) => Boolean(v.videoId));

      this.cache.set(cacheKey, formattedResults);
      return { query: trimmedQuery, results: formattedResults, cached: false };
    } catch (err: any) {
      this.logger.error(`YouTube search error for "${trimmedQuery}": ${err.message}`);
      throw new ServiceUnavailableException('YouTube search is temporarily unavailable');
    }
  }

  private formatPlaylistSearchItem(item: any): PlaylistSearchItem | null {
    const playlistId = String(item?.content_id || item?.id || '').trim();
    if (!playlistId || !/^[\w-]+$/.test(playlistId)) return null;

    const title =
      item?.metadata?.title?.text ||
      (typeof item?.title === 'object' ? item.title?.text : item?.title) ||
      'Untitled Playlist';
    const channelTitle =
      item?.metadata?.metadata?.metadata_rows?.[0]?.metadata_parts?.[0]?.text?.text ||
      item?.author?.name ||
      'YouTube';
    const thumbnailUrl =
      item?.content_image?.primary_thumbnail?.image?.[0]?.url ||
      item?.content_image?.image?.[0]?.url ||
      item?.thumbnails?.[0]?.url ||
      '';
    const overlayBadges =
      item?.content_image?.primary_thumbnail?.overlays?.[0]?.badges ||
      item?.content_image?.overlays?.[0]?.badges ||
      [];
    const videoCountText =
      overlayBadges?.[0]?.text ||
      (typeof item?.video_count === 'object' ? item.video_count?.text : item?.video_count) ||
      '';

    return {
      playlistId,
      title: String(title).trim() || 'Untitled Playlist',
      thumbnailUrl: String(thumbnailUrl),
      channelTitle: String(channelTitle).trim() || 'YouTube',
      videoCountText: String(videoCountText || '').trim(),
      url: `https://www.youtube.com/playlist?list=${playlistId}`,
    };
  }

  private formatPlaylistTrack(video: any): SearchResultItem | null {
    const videoId = String(video?.content_id || video?.id || '').trim();
    if (!/^[\w-]{11}$/.test(videoId)) return null;

    const title =
      video?.metadata?.title?.text ||
      (typeof video?.title === 'object' ? video.title?.text : video?.title) ||
      '';
    if (!String(title).trim()) return null;

    const channelTitle =
      video?.metadata?.metadata?.metadata_rows?.[0]?.metadata_parts?.[0]?.text?.text ||
      (typeof video?.author === 'object' ? video.author?.name : video?.author) ||
      'Unknown Artist';

    const badgeDuration = Array.isArray(video?.content_image?.overlays)
      ? video.content_image.overlays
          .flatMap((overlay: any) => overlay?.badges || [])
          .map((badge: any) => badge?.text)
          .find((text: unknown) => typeof text === 'string' && /^\d+(?::\d{2}){1,2}$/.test(text.trim()))
      : undefined;
    const durationText =
      badgeDuration ||
      (typeof video?.duration === 'object' ? video.duration?.text : video?.duration) ||
      '0:00';
    const durationSeconds =
      typeof video?.duration === 'object' && typeof video.duration?.seconds === 'number'
        ? video.duration.seconds
        : this.parseDurationToSeconds(durationText);

    const thumbnailUrl =
      video?.content_image?.image?.[0]?.url ||
      video?.thumbnails?.[0]?.url ||
      `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    return {
      videoId,
      title: String(title).trim(),
      thumbnailUrl: String(thumbnailUrl),
      channelTitle: String(channelTitle).trim() || 'Unknown Artist',
      duration: String(durationText).trim() || '0:00',
      durationSeconds,
      url: `https://www.youtube.com/watch?v=${videoId}`,
    };
  }

  async searchPlaylists(query: string): Promise<SearchPlaylistResponseDto> {
    const trimmedQuery = query.trim();
    if (!trimmedQuery) {
      return { query: '', results: [], cached: false };
    }

    const directPlaylistId = this.extractPlaylistId(trimmedQuery)
      ?? (/^(?:PL|OLAK5uy_|RDCLAK5uy_|UU|LL|FL)[\w-]{10,}$/.test(trimmedQuery) ? trimmedQuery : null);
    if (directPlaylistId) {
      const detail = await this.getPlaylist(directPlaylistId);
      const item: PlaylistSearchItem = {
        playlistId: detail.playlistId,
        title: detail.title,
        thumbnailUrl: detail.thumbnailUrl || detail.videos[0]?.thumbnailUrl || '',
        channelTitle: detail.channelTitle || 'YouTube',
        videoCountText: String(detail.itemCount),
        url: `https://www.youtube.com/playlist?list=${detail.playlistId}`,
      };
      return { query: trimmedQuery, results: [item], cached: false };
    }
    if (this.isYoutubeUrl(trimmedQuery)) {
      throw new BadRequestException('Paste a YouTube playlist URL containing a list= parameter');
    }

    const cacheKey = `playlists:${trimmedQuery.toLowerCase()}`;
    const cached = this.playlistSearchCache.get(cacheKey);
    if (cached) {
      return { query: trimmedQuery, results: cached, cached: true };
    }

    try {
      const yt = await this.getInnertubeClient();
      const searchResponse = await yt.search(trimmedQuery, { type: 'playlist' });
      const rawItems: any[] = (searchResponse.results || []).filter(
        (item: any) =>
          item?.type === 'LockupView' ||
          item?.type === 'Playlist' ||
          item?.type === 'CompactPlaylist' ||
          item?.type === 'GridPlaylist',
      );
      const seen = new Set<string>();
      const results: PlaylistSearchItem[] = [];
      for (const raw of rawItems) {
        const formatted = this.formatPlaylistSearchItem(raw);
        if (!formatted || seen.has(formatted.playlistId)) continue;
        seen.add(formatted.playlistId);
        results.push(formatted);
        if (results.length >= 20) break;
      }

      this.playlistSearchCache.set(cacheKey, results);
      return { query: trimmedQuery, results, cached: false };
    } catch (err: any) {
      this.logger.error(`YouTube playlist search error for "${trimmedQuery}": ${err.message}`);
      throw new ServiceUnavailableException('YouTube playlist search is temporarily unavailable');
    }
  }

  async getPlaylist(playlistId: string): Promise<PlaylistImportResponseDto> {
    const cleanId = playlistId.trim();
    if (!/^[\w-]+$/.test(cleanId)) {
      throw new BadRequestException('Invalid YouTube playlist ID');
    }

    const cached = this.playlistDetailCache.get(cleanId);
    if (cached) return cached;

    try {
      const yt = await this.getInnertubeClient();
      const playlist = await yt.getPlaylist(cleanId);
      const rawVideos: any[] = (playlist as any).videos || (playlist as any).items || [];
      const seen = new Set<string>();
      const videos: SearchResultItem[] = [];
      for (const raw of rawVideos) {
        const formatted = this.formatPlaylistTrack(raw);
        if (!formatted || seen.has(formatted.videoId)) continue;
        seen.add(formatted.videoId);
        videos.push(formatted);
        if (videos.length >= 100) break;
      }

      const info = (playlist as any).info;
      const result: PlaylistImportResponseDto = {
        playlistId: cleanId,
        title: String(info?.title || 'YouTube Playlist').trim(),
        channelTitle: String(info?.author?.name || 'YouTube').trim(),
        thumbnailUrl:
          info?.thumbnails?.[0]?.url ||
          videos[0]?.thumbnailUrl ||
          '',
        itemCount: videos.length,
        videos,
      };
      this.playlistDetailCache.set(cleanId, result);
      return result;
    } catch (err: any) {
      this.logger.error(`YouTube playlist fetch error for "${cleanId}": ${err.message}`);
      throw new ServiceUnavailableException('Could not load YouTube playlist');
    }
  }

  private async fetchGoogleSuggestions(query: string): Promise<string[]> {
    const q = encodeURIComponent(query.trim());
    const url = `https://suggestqueries-clients6.youtube.com/complete/search?client=youtube&hl=th&gl=th&ds=yt&oe=utf-8&ie=utf-8&q=${q}`;

    return new Promise((resolve) => {
      https
        .get(url, { signal: AbortSignal.timeout(2500) }, (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            resolve([]);
            return;
          }
          res.on('error', () => resolve([]));
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            try {
              const raw = Buffer.concat(chunks).toString('utf-8');
              const match = raw.match(/window\.google\.ac\.h\((.*)\)/);
              if (match && match[1]) {
                const parsed = JSON.parse(match[1]);
                const items: string[] = (parsed[1] || []).map((row: unknown) => Array.isArray(row) ? row[0] : undefined).filter((item: unknown) => typeof item === 'string' && item.trim());
                resolve(items);
              } else {
                resolve([]);
              }
            } catch {
              resolve([]);
            }
          });
        })
        .on('error', () => resolve([]));
    });
  }

  async getSuggestions(query: string): Promise<string[]> {
    const rawQuery = query.trim();
    if (!rawQuery) return [];

    const cacheKey = rawQuery.toLowerCase();
    const cached = this.suggestionCache.get(cacheKey);
    if (cached) return cached;

    try {
      const raw = await this.fetchGoogleSuggestions(rawQuery);

      // Keywords that indicate musical/karaoke/song content
      const musicKeywords = [
        'เพลง',
        'คาราโอเกะ',
        'karaoke',
        'mv',
        'cover',
        'lyrics',
        'เนื้อเพลง',
        'official',
        'audio',
        'คอร์ด',
        'คอนเสิร์ต',
        'concert',
      ];

      const musicMatches: string[] = [];
      const otherMatches: string[] = [];

      for (const item of raw) {
        const lower = item.toLowerCase();
        if (musicKeywords.some((k) => lower.includes(k))) {
          musicMatches.push(item);
        } else {
          otherMatches.push(item);
        }
      }

      // Smart music suggestions to prepend so user sees songs first
      const smartMusicPills: string[] = [];
      if (!rawQuery.startsWith('เพลง') && !rawQuery.startsWith('music')) {
        smartMusicPills.push(`เพลง ${rawQuery}`);
      }
      if (!rawQuery.includes('คาราโอเกะ') && !rawQuery.includes('karaoke')) {
        smartMusicPills.push(`${rawQuery} คาราโอเกะ`);
      }

      const set = new Set<string>();
      const finalSuggestions: string[] = [];

      for (const item of [...smartMusicPills, ...musicMatches, ...otherMatches]) {
        const normalized = item.trim();
        if (!set.has(normalized.toLowerCase()) && normalized.toLowerCase() !== rawQuery.toLowerCase()) {
          set.add(normalized.toLowerCase());
          finalSuggestions.push(normalized);
        }
      }

      const results = finalSuggestions.slice(0, 8);
      this.suggestionCache.set(cacheKey, results);
      return results;
    } catch (err: any) {
      this.logger.warn(`Could not fetch suggestions for "${rawQuery}": ${err.message}`);
      return [];
    }
  }

  async getRecommendations(videoId: string): Promise<SearchResultItem[]> {
    try {
      const yt = await this.getInnertubeClient();
      const info = await yt.getInfo(videoId);
      const watchNext = info.watch_next_feed || [];

      const recommendations: SearchResultItem[] = [];

      for (const item of watchNext as any[]) {
        const id = item.id || item.content_id;
        const title = item.title?.text || item.metadata?.title?.text || '';
        const channel = item.author?.name || item.metadata?.image?.a11y_label?.replace(/^Go to channel\s+/, '') || 'YouTube Artist';
        const thumb = item.thumbnails?.[0]?.url || (id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : '');

        if (id && title) {
          recommendations.push({
            videoId: id,
            title,
            thumbnailUrl: thumb,
            channelTitle: channel,
            duration: '0:00',
            durationSeconds: 0,
            url: `https://www.youtube.com/watch?v=${id}`,
          });
        }
        if (recommendations.length >= 6) break;
      }

      return recommendations;
    } catch (err: any) {
      this.logger.warn(`Could not get recommendations for video ${videoId}: ${err.message}`);
      return [];
    }
  }

  async getManualCaptions(videoId: string): Promise<Array<{ at: number; text: string }>> {
    if (!/^[\w-]{11}$/.test(videoId)) return [];
    const cached = this.captionCache.get(videoId);
    if (cached) return cached;

    try {
      const yt = await this.getInnertubeClient();
      const info = await yt.getInfo(videoId);
      const tracks: Array<{ language_code?: string; kind?: string; base_url?: string }> =
        (info as any).captions?.caption_tracks || [];
      // Strictly use creator-uploaded manual captions (exclude YouTube auto-generated ASR).
      const manual = tracks.filter(
        (track) => track && track.kind !== 'asr' && typeof track.base_url === 'string' && track.base_url.startsWith('https://'),
      );
      if (manual.length === 0) {
        this.captionCache.set(videoId, [], { ttl: 1000 * 60 * 30 });
        return [];
      }

      const preferred =
        manual.find((track) => /^th\b/i.test(track.language_code || '')) ||
        manual.find((track) => /^en\b/i.test(track.language_code || '')) ||
        manual[0];

      const captionUrl = new URL(preferred.base_url!);
      captionUrl.searchParams.set('fmt', 'json3');
      const res = await fetch(captionUrl.toString(), { signal: AbortSignal.timeout(4000) });
      if (!res.ok) {
        this.captionCache.set(videoId, [], { ttl: 1000 * 60 * 10 });
        return [];
      }

      const payload = await res.json() as {
        events?: Array<{ tStartMs?: number; segs?: Array<{ utf8?: string }> }>;
      };
      const nonLyricNoise = /^[\[(（](?:music|applause|laughter|เสียงดนตรี|ดนตรี|ปรบมือ)[\])）]$/i;
      const lines: Array<{ at: number; text: string }> = [];
      for (const event of payload.events || []) {
        if (typeof event.tStartMs !== 'number' || !Array.isArray(event.segs)) continue;
        const text = event.segs
          .map((seg) => seg.utf8 || '')
          .join('')
          .replace(/\s+/g, ' ')
          .trim();
        if (!text || text === '♪' || nonLyricNoise.test(text)) continue;
        const at = Math.max(0, Math.round(event.tStartMs) / 1000);
        if (lines.length && lines[lines.length - 1].text === text && Math.abs(lines[lines.length - 1].at - at) < 0.5) {
          continue;
        }
        lines.push({ at, text });
      }

      this.captionCache.set(videoId, lines, { ttl: lines.length ? 1000 * 60 * 60 * 6 : 1000 * 60 * 30 });
      return lines;
    } catch (err: any) {
      this.logger.warn(`Could not fetch manual captions for ${videoId}: ${err.message}`);
      this.captionCache.set(videoId, [], { ttl: 1000 * 60 * 5 });
      return [];
    }
  }

  async getSkipSegments(videoId: string): Promise<SkipSegment[]> {
    if (!/^[\w-]{11}$/.test(videoId)) return [];
    const cached = this.segmentCache.get(videoId);
    if (cached) return cached;

    try {
      const url = new URL('https://sponsor.ajay.app/api/skipSegments');
      url.searchParams.set('videoID', videoId);
      url.searchParams.set('categories', JSON.stringify(['music_offtopic']));
      const res = await fetch(url.toString(), {
        signal: AbortSignal.timeout(3000),
        headers: { 'User-Agent': 'PartyTube/1.0' },
      });

      if (res.status === 404) {
        this.segmentCache.set(videoId, [], { ttl: 1000 * 60 * 30 });
        return [];
      }
      if (!res.ok) {
        return [];
      }

      const raw = await res.json();
      if (!Array.isArray(raw)) return [];
      const segments: SkipSegment[] = raw
        .map((entry: any) => {
          const pair = entry?.segment;
          if (!Array.isArray(pair) || pair.length !== 2) return null;
          const start = Number(pair[0]);
          const end = Number(pair[1]);
          if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end - start < 2) {
            return null;
          }
          return {
            start,
            end,
            category: typeof entry.category === 'string' ? entry.category : 'music_offtopic',
          };
        })
        .filter((seg: SkipSegment | null): seg is SkipSegment => seg !== null)
        .sort((a, b) => a.start - b.start);

      this.segmentCache.set(videoId, segments, { ttl: 1000 * 60 * 60 * 6 });
      return segments;
    } catch (err: any) {
      this.logger.warn(`SponsorBlock lookup failed for ${videoId}: ${err.message}`);
      return [];
    }
  }
}
