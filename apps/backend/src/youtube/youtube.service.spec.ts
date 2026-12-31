import { Innertube } from 'youtubei.js';
import { YoutubeService } from './youtube.service';

// Mock Innertube so unit tests run fast and isolated without network calls
jest.mock('youtubei.js', () => {
  return {
    Innertube: {
      create: jest.fn().mockResolvedValue({
        search: jest.fn(),
        getInfo: jest.fn(),
        getPlaylist: jest.fn(),
        getSearchSuggestions: jest.fn(),
      }),
    },
    UniversalCache: jest.fn(),
  };
});

describe('YoutubeService', () => {
  let service: YoutubeService;

  beforeEach(() => {
    service = new YoutubeService();
  });

  it('resolves a pasted URL using the exact search result, including duration', async () => {
    const yt = await Innertube.create();
    (yt.search as jest.Mock).mockResolvedValueOnce({ results: [
      { type: 'Video', id: 'differentID', title: 'Unrelated' },
      { type: 'Video', id: 'K4DyBUG242c', title: 'On & On', author: { name: 'NCS' }, duration: { text: '3:28' } },
    ] });
    const { results } = await service.search('https://youtu.be/K4DyBUG242c?t=10');
    expect(results).toEqual([expect.objectContaining({ title: 'On & On', channelTitle: 'NCS', durationSeconds: 208 })]);
    expect(yt.getInfo).not.toHaveBeenCalled();
  });

  it('falls back to the requested ID when the video is unlisted', async () => {
    const yt = await Innertube.create();
    (yt.search as jest.Mock).mockResolvedValueOnce({ results: [{ type: 'Video', id: 'differentID', title: 'Another song' }] });
    (yt.getInfo as jest.Mock).mockResolvedValueOnce({ basic_info: { title: 'Unlisted', duration: 95 } });
    const { results } = await service.search('https://www.youtube.com/watch?v=K4DyBUG242c');
    expect(results[0]).toMatchObject({ videoId: 'K4DyBUG242c', title: 'Unlisted', duration: '1:35' });
  });

  it('should identify YouTube URLs correctly', () => {
    expect(service.isYoutubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(true);
    expect(service.isYoutubeUrl('https://youtu.be/dQw4w9WgXcQ')).toBe(true);
    expect(service.isYoutubeUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe(true);
    expect(service.isYoutubeUrl('https://music.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(true);
    expect(service.isYoutubeUrl('https://www.youtube.com/playlist?list=PL12345')).toBe(true);
    expect(service.isYoutubeUrl('taylor swift style')).toBe(false);
  });

  it('should extract video ID correctly', () => {
    expect(service.extractVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(service.extractVideoId('https://youtu.be/dQw4w9WgXcQ?t=10')).toBe('dQw4w9WgXcQ');
    expect(service.extractVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(service.extractVideoId('dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(service.extractVideoId('invalid query text')).toBeNull();
  });

  it('should extract playlist ID correctly', () => {
    expect(
      service.extractPlaylistId('https://www.youtube.com/playlist?list=PLMC9KNkIncKtPzgY-5rmhvj7fax8fdxoj'),
    ).toBe('PLMC9KNkIncKtPzgY-5rmhvj7fax8fdxoj');
  });

  it('should parse duration formatted strings to seconds', () => {
    expect(service.parseDurationToSeconds('3:45')).toBe(225);
    expect(service.parseDurationToSeconds('1:02:30')).toBe(3750);
    expect(service.parseDurationToSeconds('45')).toBe(45);
    expect(service.parseDurationToSeconds(180)).toBe(180);
  });
  it('accepts mobile and live URLs but rejects foreign hosts and truncated IDs', () => {
    expect(service.extractVideoId('m.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(service.extractVideoId('https://youtube.com/live/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(service.extractVideoId('https://notyoutube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(service.extractVideoId('https://youtu.be/dQw4w9WgXcQ-extra')).toBeNull();
    expect(service.extractVideoId('https://youtube.com/watch?v=dQw4w9WgXc')).toBeNull();
  });

  it('keeps unknown and malformed durations at zero', () => {
    expect(service.parseDurationToSeconds('LIVE')).toBe(0);
    expect(service.parseDurationToSeconds('1:99')).toBe(0);
    expect(service.parseDurationToSeconds(-1)).toBe(0);
  });

  it('asks for an individual video when given a playlist-only link', async () => {
    await expect(service.search('https://www.youtube.com/playlist?list=PL123'))
      .rejects.toThrow('Paste a link to an individual YouTube video');
  });

  it('searches YouTube playlists and parses LockupView playlist items', async () => {
    const yt = await Innertube.create();
    (yt.search as jest.Mock).mockResolvedValueOnce({
      results: [
        {
          type: 'LockupView',
          content_id: 'PLtest1234567890',
          metadata: {
            title: { text: 'รวมเพลงฮิต 90s' },
            metadata: {
              metadata_rows: [{ metadata_parts: [{ text: { text: 'Green Music' } }] }],
            },
          },
          content_image: {
            primary_thumbnail: {
              image: [{ url: 'https://i.ytimg.com/vi/2dSGCzeuPlA/hqdefault.jpg' }],
              overlays: [{ badges: [{ text: 'วิดีโอ 40 รายการ' }] }],
            },
          },
        },
      ],
    });

    const res = await service.searchPlaylists('เพลงฮิต 90s');
    expect(res.results).toEqual([
      {
        playlistId: 'PLtest1234567890',
        title: 'รวมเพลงฮิต 90s',
        channelTitle: 'Green Music',
        thumbnailUrl: 'https://i.ytimg.com/vi/2dSGCzeuPlA/hqdefault.jpg',
        videoCountText: 'วิดีโอ 40 รายการ',
        url: 'https://www.youtube.com/playlist?list=PLtest1234567890',
      },
    ]);
  });

  it('fetches YouTube playlist tracks from LockupView items and direct playlist URLs', async () => {
    const yt = await Innertube.create();
    (yt.getPlaylist as jest.Mock).mockResolvedValueOnce({
      info: { title: 'Party Mix', author: { name: 'DJ Test' } },
      videos: [
        {
          type: 'LockupView',
          content_id: '2dSGCzeuPlA',
          metadata: {
            title: { text: 'ซมซาน - LOSO' },
            metadata: {
              metadata_rows: [{ metadata_parts: [{ text: { text: 'GMM GRAMMY' } }] }],
            },
          },
          content_image: {
            image: [{ url: 'https://i.ytimg.com/vi/2dSGCzeuPlA/hqdefault.jpg' }],
            overlays: [{ badges: [{ text: '5:15' }] }],
          },
        },
      ],
    });

    const detail = await service.getPlaylist('PLmix1234567890');
    expect(detail).toMatchObject({
      playlistId: 'PLmix1234567890',
      title: 'Party Mix',
      channelTitle: 'DJ Test',
      itemCount: 1,
    });
    expect(detail.videos[0]).toMatchObject({
      videoId: '2dSGCzeuPlA',
      title: 'ซมซาน - LOSO',
      channelTitle: 'GMM GRAMMY',
      duration: '5:15',
      durationSeconds: 315,
    });

    const direct = await service.searchPlaylists('https://www.youtube.com/playlist?list=PLmix1234567890');
    expect(direct.results).toHaveLength(1);
    expect(direct.results[0].playlistId).toBe('PLmix1234567890');
  });

  it('extracts only creator-uploaded manual captions and ignores auto-generated ASR tracks', async () => {
    const yt = await Innertube.create();
    (yt.getInfo as jest.Mock).mockResolvedValueOnce({
      captions: {
        caption_tracks: [
          { language_code: 'th', kind: 'asr', base_url: 'https://www.youtube.com/api/timedtext?v=abc&asr=1' },
          { language_code: 'th', base_url: 'https://www.youtube.com/api/timedtext?v=abc&lang=th' },
        ],
      },
    });
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          events: [
            { tStartMs: 1489, segs: [{ utf8: 'ต้องนานเท่าไร' }] },
            { tStartMs: 3000, segs: [{ utf8: '[Music]' }] },
            { tStartMs: 4874, segs: [{ utf8: 'ท่อนถัดไป' }] },
          ],
        }),
      ),
    );

    const lines = await service.getManualCaptions('6f5sozKp0R0');
    expect(lines).toEqual([
      { at: 1.489, text: 'ต้องนานเท่าไร' },
      { at: 4.874, text: 'ท่อนถัดไป' },
    ]);
    fetchSpy.mockRestore();
  });

  it('fetches SponsorBlock music_offtopic skip segments and handles 404 gracefully', async () => {
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            { segment: [0, 28.5], category: 'music_offtopic' },
            { segment: [210, 245], category: 'music_offtopic' },
          ]),
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 404 }));

    await expect(service.getSkipSegments('6f5sozKp0R0')).resolves.toEqual([
      { start: 0, end: 28.5, category: 'music_offtopic' },
      { start: 210, end: 245, category: 'music_offtopic' },
    ]);
    await expect(service.getSkipSegments('K4DyBUG242c')).resolves.toEqual([]);
    fetchSpy.mockRestore();
  });

});
