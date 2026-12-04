import { YoutubeService } from './youtube.service';
import { LyricsService } from './lyrics.service';
export declare class YoutubeController {
    private readonly youtubeService;
    private readonly lyricsService;
    constructor(youtubeService: YoutubeService, lyricsService: LyricsService);
    getLyrics(title: string, artist: string, duration: string): Promise<{
        lines: import("./lyrics.service").LyricLine[];
    }>;
    search(q: string): Promise<{
        query: string;
        results: import("@partytube/shared-types").SearchResultItem[];
        cached: boolean;
    }>;
    getSuggestions(q: string): Promise<{
        query: string;
        suggestions: string[];
    }>;
    getRecommendations(videoId: string): Promise<{
        videoId: string;
        results: import("@partytube/shared-types").SearchResultItem[];
    }>;
}
