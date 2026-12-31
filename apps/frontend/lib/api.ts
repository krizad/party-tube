import {
  RoomPreset,
  CreateRoomResponseDto,
  GetRoomResponseDto,
  SearchVideoResponseDto,
  SearchPlaylistResponseDto,
  PlaylistImportResponseDto,
  SearchSuggestionsResponseDto,
  SkipSegment,
  VideoSegmentsResponseDto,
} from '@partytube/shared-types';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

// Restrict API requests to the known deployment origins so a misconfigured
// NEXT_PUBLIC_API_URL can never point requests at another host (SSRF guard).
const ALLOWED_API_ORIGINS = new Set([
  'http://localhost:3001',
  'https://partytube-api.krida.cloud',
]);

function apiUrl(path: string): string {
  const origin = new URL(API_BASE_URL).origin;
  if (!ALLOWED_API_ORIGINS.has(origin)) {
    throw new Error(`Untrusted API origin: ${origin}. Update ALLOWED_API_ORIGINS in lib/api.ts.`);
  }
  return origin + path;
}

export async function createRoom(title?: string, preset?: RoomPreset): Promise<CreateRoomResponseDto> {
  const res = await fetch(apiUrl('/api/rooms'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, preset }),
  });

  if (!res.ok) {
    const error = await res.json().catch(() => ({ message: 'Failed to create room' }));
    throw new Error(error.message || 'Failed to create room');
  }

  return res.json();
}

export class RoomUnavailable extends Error {}

export async function getRoom(code: string): Promise<GetRoomResponseDto> {
  const res = await fetch(apiUrl(`/api/rooms/${encodeURIComponent(code)}`), { cache: 'no-store', signal: AbortSignal.timeout(10000) });
  if (res.status === 404) throw new RoomUnavailable();
  if (!res.ok) throw new Error('Room lookup failed');
  const room = await res.json();
  if (room.status !== 'ACTIVE') throw new RoomUnavailable();
  return room;
}

export async function searchYouTube(query: string, signal?: AbortSignal): Promise<SearchVideoResponseDto> {
  const res = await fetch(apiUrl(`/api/youtube/search?q=${encodeURIComponent(query)}`), { signal });
  if (!res.ok) {
    const error = await res.json().catch(() => ({ message: 'Search failed' }));
    throw new Error(error.message || 'Search failed');
  }
  return res.json();
}

export async function searchYouTubePlaylists(query: string, signal?: AbortSignal): Promise<SearchPlaylistResponseDto> {
  const res = await fetch(apiUrl(`/api/youtube/playlists?q=${encodeURIComponent(query)}`), { signal });
  if (!res.ok) {
    const error = await res.json().catch(() => ({ message: 'Playlist search failed' }));
    throw new Error(error.message || 'Playlist search failed');
  }
  return res.json();
}

export async function getYouTubePlaylist(playlistId: string, signal?: AbortSignal): Promise<PlaylistImportResponseDto> {
  const res = await fetch(apiUrl(`/api/youtube/playlist?id=${encodeURIComponent(playlistId)}`), { signal });
  if (!res.ok) {
    const error = await res.json().catch(() => ({ message: 'Could not load playlist' }));
    throw new Error(error.message || 'Could not load playlist');
  }
  return res.json();
}

export async function getSearchSuggestions(query: string, signal?: AbortSignal): Promise<string[]> {
  if (!query || !query.trim()) return [];
  try {
    const res = await fetch(apiUrl(`/api/youtube/suggestions?q=${encodeURIComponent(query)}`), { signal });
    if (!res.ok) return [];
    const data: SearchSuggestionsResponseDto = await res.json();
    return data.suggestions || [];
  } catch {
    return [];
  }
}

export interface SyncedLyricLine {
  at: number;
  text: string;
}

export async function getSyncedLyrics(
  title: string, artist: string, duration: number, signal: AbortSignal, videoId?: string,
): Promise<SyncedLyricLine[]> {
  const params = new URLSearchParams({ title, artist, duration: String(Math.round(duration)) });
  if (videoId) params.set('videoId', videoId);
  const response = await fetch(apiUrl(`/api/youtube/lyrics?${params}`), { signal });
  if (!response.ok) return [];
  const { lines } = await response.json() as { lines: SyncedLyricLine[] };
  return lines;
}

export async function getSkipSegments(videoId: string, signal?: AbortSignal): Promise<SkipSegment[]> {
  try {
    const response = await fetch(apiUrl(`/api/youtube/segments?videoId=${encodeURIComponent(videoId)}`), { signal });
    if (!response.ok) return [];
    const data = await response.json() as VideoSegmentsResponseDto;
    return Array.isArray(data.segments) ? data.segments : [];
  } catch {
    return [];
  }
}
