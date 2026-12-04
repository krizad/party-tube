'use client';

import React, { useState, useEffect } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { usePartySocket } from '@/hooks/usePartySocket';
import { Header } from '@/components/Header';
import { HostPlayer } from '@/components/HostPlayer';
import { LiveQueue } from '@/components/LiveQueue';
import { QRCodeCard } from '@/components/QRCodeCard';
import { SearchBar } from '@/components/SearchBar';
import { MembersModal } from '@/components/MembersModal';
import { PartySettings } from '@/components/PartySettings';
import { PartyDialog } from '@/components/PartyDialog';
import { TvController } from '@/components/TvController';
import { SavedPlaylists } from '@/components/SavedPlaylists';
import { QrCode, Plus, Settings, ListMusic, Monitor, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslation } from '@/lib/i18n';

export default function HostPage() {
  const { t } = useTranslation();
  const params = useParams();
  const searchParams = useSearchParams();
  const roomCode = ((params.code as string) || '').toUpperCase();
  const tokenFromUrl = searchParams.get('token') || '';

  const [hostToken, setHostToken] = useState<string | null>(null);
  const [showQRModal, setShowQRModal] = useState(false);
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showTvLink, setShowTvLink] = useState(false);
  const [showPlaylists, setShowPlaylists] = useState(false);
  const [showMembersModal, setShowMembersModal] = useState(false);
  const [remoteSeekRequest, setRemoteSeekRequest] = useState<{ time: number } | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const stored = localStorage.getItem(`partytube_host_token_${roomCode}`);
      const token = tokenFromUrl || stored || '';
      setHostToken(token);
      if (tokenFromUrl) {
        localStorage.setItem(`partytube_host_token_${roomCode}`, tokenFromUrl);
      }
    }
  }, [roomCode, tokenFromUrl]);

  const handleSeekCommand = React.useCallback((time: number) => {
    setRemoteSeekRequest({ time });
  }, []);

  const {
    isConnected, isPlaybackOwner, playbackDevice, playbackCommand, issuedDisplayToken,
    isPlaying, currentTime, duration, controlPlayback, seekTrack,
    settings, requests, skipVote, updateSettings, decideRequest, restorePlaylist,
    queue,
    history,
    members,
    currentTrack,
    guestCount,
    addToQueue,
    removeFromQueue,
    reorderQueue,
    sendTimeUpdate,
    notifyPlayerEnded,
    notifyPlaybackError,
    notifyPlayerState,
    skipTrack,
  } = usePartySocket({
    roomCode: hostToken === null ? '' : roomCode,
    nickname: 'Host (TV)',
    role: 'host',
    hostToken: hostToken ?? undefined,
    onSeekCommand: handleSeekCommand,
  });

  const tvPath = issuedDisplayToken ? `/display/${encodeURIComponent(roomCode)}#${issuedDisplayToken}` : '';
  const tvLink = tvPath && typeof window !== 'undefined' ? new URL(tvPath, window.location.origin).href : '';

  return (
    <div className="min-h-screen bg-party-dark flex flex-col">
      <Header
        roomCode={roomCode}
        guestCount={guestCount}
        isConnected={isConnected}
        isHost={true}
        onOpenQR={() => setShowQRModal(true)}
        onOpenMembers={() => setShowMembersModal(true)}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 flex flex-col space-y-3.5">
          {isPlaybackOwner ? (
            <HostPlayer
              currentTrack={currentTrack}
              initialPlayback={playbackDevice?.checkpoint}
              playbackCommand={playbackCommand}
              karaoke={settings.karaoke}
              nextSinger={queue[0]?.singer}
              onEnded={notifyPlayerEnded}
              onSkip={skipTrack}
              onError={notifyPlaybackError}
              onTimeUpdate={sendTimeUpdate}
              onPlaybackState={notifyPlayerState}
              seekRequest={remoteSeekRequest}
              roomCode={roomCode}
            />
          ) : (
            <TvController key={currentTrack?.id} track={currentTrack} device={playbackDevice} connected={isConnected}
              isPlaying={isPlaying} currentTime={currentTime} duration={duration}
              onPlayPause={() => controlPlayback(isPlaying ? 'paused' : 'playing')} onSeek={seekTrack} onSkip={skipTrack} />
          )}

          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-party-glowBorder bg-party-card p-3">
            <button onClick={() => setShowSearchModal(true)}
              className="flex min-h-11 items-center gap-2 rounded-xl bg-party-neonPurple px-4 text-sm font-semibold text-white hover:bg-purple-600">
              <Plus className="h-4 w-4" aria-hidden="true" /> {t('addSongBtn')}
            </button>
            <button onClick={() => setShowQRModal(true)}
              className="flex min-h-11 items-center gap-2 rounded-xl bg-party-cardHover px-3 text-sm">
              <QrCode className="h-4 w-4 text-party-neonPink" aria-hidden="true" /> {t('showQRBtn')}
            </button>
            <button type="button" onClick={() => setShowTvLink(true)} disabled={!isConnected || !tvPath}
              className="flex min-h-11 items-center gap-2 rounded-xl bg-party-cardHover px-3 text-sm disabled:opacity-50">
              <Monitor className="h-4 w-4 text-party-neonCyan" aria-hidden="true" /> {t('openTvScreen')}
            </button>
            <div className="flex flex-wrap gap-1 sm:ml-auto">
              <button onClick={() => setShowSettings(true)} disabled={!isConnected}
                className="flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm hover:bg-party-cardHover disabled:opacity-50">
                <Settings className="h-4 w-4" aria-hidden="true" /> {t('partySettings')}
              </button>
              <button onClick={() => setShowPlaylists(true)}
                className="flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm hover:bg-party-cardHover">
                <ListMusic className="h-4 w-4" aria-hidden="true" /> {t('savedPlaylists')}
              </button>
            </div>
          </div>
        </div>

        <div className="lg:col-span-4 flex flex-col space-y-5">
          {requests.length > 0 && (
            <section className="space-y-2 rounded-xl border border-party-glowBorder bg-party-card p-3">
              <h2 className="text-sm font-semibold">{t('pendingRequests')} ({requests.length})</h2>
              {requests.map((request) => (
                <div key={request.id} className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="flex-1">{request.title} · {request.addedBy}</span>
                  {request.singer && <span>{t('sungBy', { name: request.singer })}</span>}
                  <button onClick={() => decideRequest(request.id, true)} className="min-h-11 rounded-lg bg-party-neonPurple px-3">{t('approveRequest')}</button>
                  <button onClick={() => decideRequest(request.id, false)} className="min-h-11 rounded-lg bg-party-cardHover px-3">{t('rejectRequest')}</button>
                </div>
              ))}
            </section>
          )}
          <LiveQueue
            queue={queue}
            history={history}
            currentTrack={currentTrack}
            isHost={true}
            onRemove={removeFromQueue}
            onReorder={settings.fairQueue ? undefined : reorderQueue}
            onRequeue={(item) => {
              addToQueue({
                videoId: item.videoId,
                title: item.title,
                thumbnailUrl: item.thumbnailUrl,
                channelTitle: item.channelTitle,
                durationSeconds: item.durationSeconds,
                singer: item.singer ?? undefined,
                addedBy: 'Host (TV)',
              });
            }}
          />

          {settings.skipMode !== 'off' && currentTrack && (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-party-card p-3 text-sm">
              <span>{t('skipVoting')} {t('voteCount', { count: skipVote.voters.length, threshold: settings.skipThreshold })}</span>
              {settings.skipMode === 'host' && skipVote.voters.length >= settings.skipThreshold && (
                <button onClick={skipTrack} className="rounded-lg bg-party-neonPurple px-2 py-1 text-xs">
                  {t('confirmVotedSkip')}
                </button>
              )}
            </div>
          )}
          <div className="hidden lg:block">
            <QRCodeCard roomCode={roomCode} />
          </div>
        </div>
      </main>

      {showTvLink && tvLink && (
        <PartyDialog title={t('openTvScreen')} onClose={() => setShowTvLink(false)}>
          <p className="mb-3 text-sm text-gray-300">{t('tvLinkHelp')}</p>
          <input readOnly value={tvLink} aria-label={t('tvScreenLink')} onFocus={(event) => event.target.select()}
            className="min-h-11 w-full rounded-lg bg-party-cardHover px-3 text-sm text-gray-200" />
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={async () => {
              try {
                await navigator.clipboard.writeText(tvLink);
                toast.success(t('tvLinkCopied'));
              } catch {
                toast.info(t('selectTvLink'));
              }
            }} className="flex min-h-11 items-center gap-2 rounded-lg bg-party-neonPurple px-3 text-sm font-semibold">
              <Copy className="h-4 w-4" aria-hidden="true" /> {t('copyTvLink')}
            </button>
            <a href={tvPath} target="_blank" rel="noopener noreferrer"
              className="flex min-h-11 items-center rounded-lg bg-party-cardHover px-3 text-sm">{t('openInNewTab')}</a>
          </div>
        </PartyDialog>
      )}

      {showSettings && (
        <PartySettings settings={settings} onSave={updateSettings} onClose={() => setShowSettings(false)} />
      )}
      {showPlaylists && (
        <SavedPlaylists history={history} onRestore={restorePlaylist} onClose={() => setShowPlaylists(false)} />
      )}

      {showQRModal && (
        <QRCodeCard
          roomCode={roomCode}
          isModal={true}
          onClose={() => setShowQRModal(false)}
        />
      )}

      {showMembersModal && (
        <MembersModal
          isOpen={showMembersModal}
          onClose={() => setShowMembersModal(false)}
          members={members}
          roomCode={roomCode}
        />
      )}

      {showSearchModal && (
        <PartyDialog title={t('addSongHostModal')} onClose={() => setShowSearchModal(false)}>
          <SearchBar karaoke={settings.karaoke} focusOnOpen
            unavailableVideos={new Set([...queue, ...requests].map((track) => track.videoId))}
            onAddSong={(song) => addToQueue({ ...song, addedBy: 'Host (TV)' })}
          />
          <div className="mt-4 flex justify-end border-t border-party-glowBorder pt-3">
            <button onClick={() => setShowSearchModal(false)}
              className="min-h-11 rounded-lg bg-party-cardHover px-4 text-sm">
              {t('finishSearch')}
            </button>
          </div>
        </PartyDialog>
      )}
    </div>
  );
}
