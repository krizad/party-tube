import { Controller, Get, Query, BadRequestException } from '@nestjs/common';
import { YoutubeService } from './youtube.service';
import { LyricsService } from './lyrics.service';

@Controller('api/youtube')
export class YoutubeController {
  constructor(
    private readonly youtubeService: YoutubeService,
    private readonly lyricsService: LyricsService,
  ) {}

  @Get('lyrics')
  async getLyrics(
    @Query('title') title: string,
    @Query('artist') artist: string,
    @Query('duration') duration: string,
    @Query('videoId') videoId?: string,
  ) {
    const seconds = Number(duration);
    if (typeof title !== 'string' || !title.trim() || title.length > 250 ||
        typeof artist !== 'string' || artist.length > 200 ||
        typeof duration !== 'string' || !Number.isInteger(seconds) || seconds < 1 || seconds > 1800) {
      throw new BadRequestException('Invalid lyrics lookup');
    }
    const cleanVideoId = typeof videoId === 'string' && /^[\w-]{11}$/.test(videoId.trim()) ? videoId.trim() : undefined;
    const lines = await this.lyricsService.getSyncedLyrics(title.trim(), artist.trim(), seconds, cleanVideoId);
    return { lines };
  }

  @Get('segments')
  async getSegments(@Query('videoId') videoId: string) {
    if (typeof videoId !== 'string' || !/^[\w-]{11}$/.test(videoId.trim())) {
      throw new BadRequestException('A valid videoId is required');
    }
    const cleanId = videoId.trim();
    const segments = await this.youtubeService.getSkipSegments(cleanId);
    return { videoId: cleanId, segments };
  }

  @Get('search')
  async search(@Query('q') q: string) {
    if (typeof q !== 'string' || !q.trim()) {
      throw new BadRequestException('Search query parameter "q" is required');
    }
    if (q.length > 500) throw new BadRequestException('Search query is too long');
    return this.youtubeService.search(q);
  }

  @Get('playlists')
  async searchPlaylists(@Query('q') q: string) {
    if (typeof q !== 'string' || !q.trim()) {
      throw new BadRequestException('Search query parameter "q" is required');
    }
    if (q.length > 500) throw new BadRequestException('Search query is too long');
    return this.youtubeService.searchPlaylists(q);
  }

  @Get('playlist')
  async getPlaylist(@Query('id') id: string) {
    if (typeof id !== 'string' || !id.trim() || id.length > 150) {
      throw new BadRequestException('Playlist id is required');
    }
    return this.youtubeService.getPlaylist(id);
  }

  @Get('suggestions')
  async getSuggestions(@Query('q') q: string) {
    if (typeof q !== 'string' || !q.trim()) {
      return { query: '', suggestions: [] };
    }
    if (q.length > 500) return { query: q, suggestions: [] };
    const suggestions = await this.youtubeService.getSuggestions(q);
    return { query: q, suggestions };
  }

  @Get('recommendations')
  async getRecommendations(@Query('videoId') videoId: string) {
    if (typeof videoId !== 'string' || !/^[\w-]{11}$/.test(videoId)) {
      throw new BadRequestException('A valid videoId is required');
    }
    const recommendations = await this.youtubeService.getRecommendations(videoId);
    return { videoId, results: recommendations };
  }
}
