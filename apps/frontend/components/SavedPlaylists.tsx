'use client';

import { useState } from 'react';
import type { AddQueueItemPayload, QueueItem } from '@partytube/shared-types';
import { toast } from 'sonner';
import { useTranslation } from '@/lib/i18n';
import { PartyDialog } from './PartyDialog';
import { ChevronDown } from 'lucide-react';

type SavedTrack = Omit<AddQueueItemPayload, 'roomCode'>;

interface Playlist {
  id: string;
  name: string;
  tracks: SavedTrack[];
}

const storageKey = 'partytube_saved_playlists';

export function SavedPlaylists({ history, onRestore, onClose }: {
  history: QueueItem[];
  onRestore: (tracks: SavedTrack[]) => boolean;
  onClose: () => void;
}) {
  const { t, language } = useTranslation();
  const [playlists, setPlaylists] = useState<Playlist[]>(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
      return Array.isArray(stored) ? stored : [];
    } catch {
      return [];
    }
  });
  const [selectedId, setSelectedId] = useState(playlists[0]?.id ?? '');
  const [name, setName] = useState('');
  const [selectedTracks, setSelectedTracks] = useState<number[]>([]);
  const selected = playlists.find((playlist) => playlist.id === selectedId);

  const persist = (next: Playlist[]) => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setPlaylists(next);
      return true;
    } catch {
      toast.error(t('playlistSaveFailed'));
      return false;
    }
  };

  function saveHistory(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!history.length) return;
    const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date());
    const playlist: Playlist = {
      id: globalThis.crypto.randomUUID?.() ?? String(Date.now()),
      name: name.trim() || t('saveHistoryName', { date }),
      tracks: [...history].reverse().map(({ videoId, title, thumbnailUrl, channelTitle, durationSeconds, singer }) => ({
        videoId, title, thumbnailUrl, channelTitle, durationSeconds, singer: singer ?? undefined, addedBy: 'Host (TV)',
      })),
    };
    if (!persist([playlist, ...playlists])) return;
    setSelectedId(playlist.id);
    setSelectedTracks([]);
    setName('');
    toast.success(t('playlistSaved'));
  }

  function restore(tracks: SavedTrack[]) {
    if (onRestore(tracks)) onClose();
  }

  function deleteSelected() {
    if (!window.confirm(t('deletePlaylistConfirm'))) return;
    const remaining = playlists.filter((playlist) => playlist.id !== selectedId);
    if (persist(remaining)) {
      setSelectedId(remaining[0]?.id ?? '');
      setSelectedTracks([]);
    }
  }

  return (
    <PartyDialog title={t('savedPlaylists')} onClose={onClose}>
      <div className="space-y-4">
        {selected ? (
          <>
            <select value={selectedId} aria-label={t('savedPlaylists')}
              onChange={(event) => { setSelectedId(event.target.value); setSelectedTracks([]); }}
              className="min-h-11 w-full rounded-lg bg-party-cardHover px-3 text-sm">
              {playlists.map((playlist) => <option key={playlist.id} value={playlist.id}>{playlist.name}</option>)}
            </select>
            <button onClick={() => restore(selected.tracks)}
              className="min-h-11 w-full rounded-lg bg-party-neonPurple px-3 py-2 text-sm font-semibold">
              {t('restoreAll')} ({selected.tracks.length})
            </button>
            <details key={selected.id} className="group rounded-lg border border-party-glowBorder px-3">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm [&::-webkit-details-marker]:hidden">
                {t('choosePlaylistSongs')}
                <ChevronDown className="h-4 w-4 group-open:rotate-180" aria-hidden="true" />
              </summary>
              <div className="max-h-48 overflow-y-auto">
                {selected.tracks.map((track, index) => (
                  <label key={index} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
                    <input type="checkbox" checked={selectedTracks.includes(index)}
                      onChange={(event) => setSelectedTracks(event.target.checked
                        ? [...selectedTracks, index] : selectedTracks.filter((item) => item !== index))} />
                    <span>{track.title}</span>
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                <button disabled={!selectedTracks.length}
                  onClick={() => restore(selected.tracks.filter((_, index) => selectedTracks.includes(index)))}
                  className="min-h-11 rounded-lg bg-party-cardHover px-3 disabled:opacity-50">
                  {t('restoreSelected')}
                </button>
                <button onClick={deleteSelected} className="min-h-11 px-2 text-rose-300">
                  {t('deletePlaylist')}
                </button>
              </div>
            </details>
          </>
        ) : (
          <p className="text-sm text-gray-300">{t('noSavedPlaylists')}</p>
        )}
        {history.length > 0 && (
          <form onSubmit={saveHistory} className="flex flex-wrap items-center gap-2 border-t border-party-glowBorder pt-4">
            <input value={name} maxLength={80} placeholder={t('optionalPlaylistName')} aria-label={t('optionalPlaylistName')}
              className="min-h-11 min-w-44 flex-1 rounded-lg bg-party-cardHover px-3 text-sm"
              onChange={(event) => setName(event.target.value)} />
            <button className="min-h-11 rounded-lg border border-party-glowBorder bg-party-cardHover px-3 text-sm">
              {t('saveHistory')}
            </button>
          </form>
        )}
      </div>
    </PartyDialog>
  );
}
