import {
  CreateRoomResponseDto,
  GetRoomResponseDto,
  SearchVideoResponseDto,
  SearchSuggestionsResponseDto,
} from '@partytube/shared-types';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

// Restrict API requests to the known deployment origins so a misconfigured
// NEXT_PUBLIC_API_URL can never point requests at another host (SSRF guard).
const ALLOWED_API_ORIGINS = new Set([
  'http://localhost:3001',
  'https://partytube.krida.cloud',
]);

function apiUrl(path: string): string {
  const origin = new URL(API_BASE_URL).origin;
  if (!ALLOWED_API_ORIGINS.has(origin)) {
    throw new Error(`Untrusted API origin: ${origin}. Update ALLOWED_API_ORIGINS in lib/api.ts.`);
  }
  return origin + path;
}

export async function createRoom(title?: string): Promise<CreateRoomResponseDto> {
  const res = await fetch(apiUrl('/api/rooms'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });

  if (!res.ok) {
    const error = await res.json().catch(() => ({ message: 'Failed to create room' }));
    throw new Error(error.message || 'Failed to create room');
  }

  return res.json();
}

export async function getRoom(code: string): Promise<GetRoomResponseDto> {
  const res = await fetch(apiUrl(`/api/rooms/${encodeURIComponent(code)}`));
  if (!res.ok) {
    const error = await res.json().catch(() => ({ message: 'Room not found' }));
    throw new Error(error.message || 'Room not found');
  }
  return res.json();
}

export async function searchYouTube(query: string, signal?: AbortSignal): Promise<SearchVideoResponseDto> {
  const res = await fetch(apiUrl(`/api/youtube/search?q=${encodeURIComponent(query)}`), { signal });
  if (!res.ok) {
    const error = await res.json().catch(() => ({ message: 'Search failed' }));
    throw new Error(error.message || 'Search failed');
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
  title: string, artist: string, duration: number, signal: AbortSignal,
): Promise<SyncedLyricLine[]> {
  const params = new URLSearchParams({ title, artist, duration: String(Math.round(duration)) });
  const response = await fetch(apiUrl(`/api/youtube/lyrics?${params}`), { signal });
  if (!response.ok) return [];
  const { lines } = await response.json() as { lines: SyncedLyricLine[] };
  return lines;
}
