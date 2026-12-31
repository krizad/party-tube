jest.mock('youtubei.js', () => ({
  Innertube: { create: jest.fn() },
  UniversalCache: jest.fn(),
}));

import { LyricsService, parseSyncedLyrics } from './lyrics.service';

describe('LyricsService', () => {
  let service: LyricsService;
  let fetchProvider: jest.SpyInstance;
  const syncedLyrics = '[00:03.20]First fixture line\n[00:09.50]Second fixture line';
  const record = { trackName: 'ทดสอบ', artistName: 'ศิลปิน', duration: 180, syncedLyrics };

  beforeEach(() => {
    service = new LyricsService();
    fetchProvider = jest.spyOn(global, 'fetch');
  });

  afterEach(() => fetchProvider.mockRestore());

  it('parses fractional timestamps, offsets, blank sections and repeated timings', () => {
    expect(parseSyncedLyrics('[offset:200]\n[00:10.50][01:02.0]A\n[00:09.45]\n[00:95]Invalid\n[ar:Name]'))
      .toEqual([{ at: 9.25, text: '' }, { at: 10.3, text: 'A' }, { at: 61.8, text: 'A' }]);
  });

  it('matches a decorated Thai title and does not use another artist or version', async () => {
    fetchProvider.mockResolvedValue(new Response(JSON.stringify([
      { ...record, artistName: 'Other artist', syncedLyrics: '[00:04]Wrong artist' },
      { ...record, duration: 200, syncedLyrics: '[00:04]Wrong duration' },
      record,
    ])));
    await expect(service.getSyncedLyrics('ทดสอบ - ศิลปิน 【OFFICIAL MV】', 'ศิลปิน - Topic', 180))
      .resolves.toEqual([
        { at: 3.2, text: 'First fixture line' },
        { at: 9.5, text: 'Second fixture line' },
      ]);
    const url = fetchProvider.mock.calls[0][0] as URL;
    expect(url.searchParams.get('track_name')).toBe('ทดสอบ');
    expect(url.searchParams.get('artist_name')).toBe('ศิลปิน');
  });

  it('shares and caches an identical lookup', async () => {
    fetchProvider.mockResolvedValue(new Response(JSON.stringify([record])));
    const lookup = () => service.getSyncedLyrics('ทดสอบ', 'ศิลปิน', 180);
    await expect(Promise.all([lookup(), lookup()])).resolves.toEqual([
      parseSyncedLyrics(syncedLyrics), parseSyncedLyrics(syncedLyrics),
    ]);
    await lookup();
    expect(fetchProvider).toHaveBeenCalledTimes(1);
  });

  it('falls back silently for a provider error or a karaoke version', async () => {
    fetchProvider.mockResolvedValue(new Response(null, { status: 429 }));
    await expect(service.getSyncedLyrics('ทดสอบ', 'ศิลปิน', 180)).resolves.toEqual([]);
    await expect(service.getSyncedLyrics('ทดสอบ (คาราโอเกะ)', 'ศิลปิน', 180)).resolves.toEqual([]);
    expect(fetchProvider).toHaveBeenCalledTimes(1);
  });

  it('matches Thai MV titles with English subtitles, record labels, and intro duration offsets', async () => {
    const thaiRecord = {
      trackName: 'ลืมไปแล้วว่าลืมยังไง',
      artistName: 'Jeff Satur',
      duration: 242,
      syncedLyrics: '[00:05.00]ลืมไปแล้วว่าลืมยังไง\n[00:10.00]ท่อนถัดไป',
    };
    fetchProvider
      .mockResolvedValueOnce(new Response(JSON.stringify([])))
      .mockResolvedValueOnce(new Response(JSON.stringify([thaiRecord])));

    await expect(
      service.getSyncedLyrics(
        'ลืมไปแล้วว่าลืมยังไง (Fade) - Jeff Satur | Official MV | Wayfer Records',
        'Wayfer Records',
        248,
      ),
    ).resolves.toEqual([
      { at: 5, text: 'ลืมไปแล้วว่าลืมยังไง' },
      { at: 10, text: 'ท่อนถัดไป' },
    ]);
  });

  it('falls back to YouTube manual captions when LRCLIB has no match', async () => {
    const mockYoutube = {
      getManualCaptions: jest.fn().mockResolvedValue([
        { at: 1.5, text: 'ต้องนานเท่าไร' },
        { at: 4.9, text: 'ที่เรื่องราวนี้มันถึงจะผ่านพ้นไป' },
      ]),
    };
    const withFallback = new LyricsService(mockYoutube as any);
    fetchProvider.mockResolvedValue(new Response(JSON.stringify([])));

    await expect(
      withFallback.getSyncedLyrics('เพลงไทยใหม่', 'ศิลปินไทย', 210, '6f5sozKp0R0'),
    ).resolves.toEqual([
      { at: 1.5, text: 'ต้องนานเท่าไร' },
      { at: 4.9, text: 'ที่เรื่องราวนี้มันถึงจะผ่านพ้นไป' },
    ]);
    expect(mockYoutube.getManualCaptions).toHaveBeenCalledWith('6f5sozKp0R0');
  });
});
