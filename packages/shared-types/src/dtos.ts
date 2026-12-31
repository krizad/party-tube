export interface CreateRoomDto {
  preset?: import('./models').RoomPreset;
  title?: string;
}

export interface CreateRoomResponseDto {
  id: string;
  code: string;
  hostToken: string;
  title?: string;
}

export interface GetRoomResponseDto {
  id: string;
  code: string;
  title?: string;
  status: string;
  currentQueueItemId?: string | null;
  guestCount: number;
  queueLength: number;
}

export interface SearchResultItem {
  videoId: string;
  title: string;
  thumbnailUrl: string;
  channelTitle: string;
  duration: string;
  durationSeconds: number;
  url: string;
}

export interface SearchVideoResponseDto {
  query: string;
  results: SearchResultItem[];
  cached?: boolean;
}

export interface SearchSuggestionsResponseDto {
  query: string;
  suggestions: string[];
}

export interface PlaylistSearchItem {
  playlistId: string;
  title: string;
  thumbnailUrl: string;
  channelTitle: string;
  videoCountText: string;
  url: string;
}

export interface SearchPlaylistResponseDto {
  query: string;
  results: PlaylistSearchItem[];
  cached?: boolean;
}

export interface PlaylistImportResponseDto {
  playlistId: string;
  title: string;
  channelTitle?: string;
  thumbnailUrl?: string;
  itemCount: number;
  videos: SearchResultItem[];
}

export interface SkipSegment {
  start: number;
  end: number;
  category: string;
}

export interface VideoSegmentsResponseDto {
  videoId: string;
  segments: SkipSegment[];
}
