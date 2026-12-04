export interface LyricLine {
    at: number;
    text: string;
}
export declare function parseSyncedLyrics(value: string): LyricLine[];
export declare class LyricsService {
    private readonly cache;
    private readonly inFlight;
    getSyncedLyrics(title: string, artist: string, duration: number): Promise<LyricLine[]>;
    private lookup;
}
