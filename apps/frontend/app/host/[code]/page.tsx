'use client';

import React, { useState, useEffect } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { usePartySocket } from '@/hooks/usePartySocket';
import { Header } from '@/components/Header';
import Link from 'next/link';
import type { PartyRecap } from '@partytube/shared-types';
import { Requests } from '@/components/Requests';
import { HostPlayer, type HostPlayerHandle } from '@/components/HostPlayer';
import { LiveQueue } from '@/components/LiveQueue';
import { QRCodeCard } from '@/components/QRCodeCard';
import { SearchBar } from '@/components/SearchBar';
import { YouTubePlaylistSearch } from '@/components/YouTubePlaylistSearch';
import { MembersModal } from '@/components/MembersModal';
import { PartySettings } from '@/components/PartySettings';
import { PartyDialog } from '@/components/PartyDialog';
import { TvController } from '@/components/TvController';
import { SavedPlaylists } from '@/components/SavedPlaylists';
import { QrCode, Plus, Settings, ListMusic, ListVideo, Monitor, Copy, Maximize, ChartColumn, Users, Tv, Loader2, Video, VideoOff, Search, ExternalLink } from 'lucide-react';
import { normalizeCode, readList, roomKey, saveList, validCode, type RecentRoom } from '@/lib/party';
import { toast } from 'sonner';
import { useTranslation } from '@/lib/i18n';

export default function HostPage() {
  const { t } = useTranslation();
  const router = useRouter();
  const params = useParams();
  const searchParams = useSearchParams();
  const roomCode = ((params.code as string) || '').toUpperCase();
  const tokenFromUrl = searchParams.get('token') || '';
  const pairFromUrl = normalizeCode(searchParams.get('pair') || '').slice(0, 6);

  const [hostToken, setHostToken] = useState<string | null>(tokenFromUrl || null);
  const [isAndroidTv, setIsAndroidTv] = useState(false);
  const [hostNickname, setHostNickname] = useState('Host');
  const player = React.useRef<HostPlayerHandle>(null);
  const [recap, setRecap] = useState<PartyRecap>();
  const [loadingRecap, setLoadingRecap] = useState(false);
  const [showQRModal, setShowQRModal] = useState(false);
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [searchModalTab, setSearchModalTab] = useState<'songs' | 'playlists'>('songs');
  const [showSettings, setShowSettings] = useState(false);
  const [showTvLink, setShowTvLink] = useState(false);
  const [tvPairInput, setTvPairInput] = useState('');
  const [pairingTv, setPairingTv] = useState(false);
  const autoPairedRef = React.useRef<string>('');
  const [showPlaylists, setShowPlaylists] = useState(false);
  const [showMembersModal, setShowMembersModal] = useState(false);
  const [remoteSeekRequest, setRemoteSeekRequest] = useState<{ time: number } | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const androidTv = Boolean((window as Window & { PartyTubeAndroid?: { isAndroidTv?: () => boolean } }).PartyTubeAndroid?.isAndroidTv?.());
      if (androidTv) {
        setIsAndroidTv(true);
        router.replace('/tv');
        return;
      }
      const key = 'partytube_host_token_' + roomCode;
      let stored = '';
      try { stored = localStorage.getItem(key) || sessionStorage.getItem(key) || ''; } catch {}
      try {
        const savedName = sessionStorage.getItem('partytube_name_' + roomCode)?.trim();
        if (savedName) setHostNickname(savedName);
      } catch {}
      const token = tokenFromUrl || stored || '';
      setHostToken(token);
    }
  }, [roomCode, tokenFromUrl, router]);

  const handleSeekCommand = React.useCallback((time: number) => {
    setRemoteSeekRequest({ time });
  }, []);

  const handleHostDemoted = React.useCallback(({ roomCode: targetCode, to }: { roomCode: string; to: string }) => {
    const key = 'partytube_host_token_' + targetCode;
    try { localStorage.removeItem(key); } catch {}
    try { sessionStorage.removeItem(key); } catch {}
    const filtered = readList<RecentRoom>(roomKey).filter((item) => !(item.code === targetCode && item.host));
    saveList(roomKey, filtered);
    toast.info(t('hostTransferredToast', { name: to }));
    router.replace('/room/' + encodeURIComponent(targetCode));
  }, [router, t]);

  const {
    getRecap, pairTv, setCoHost, transferHost, reaction, setAutoDj, showQrOnTv, showTvQueue, toggleTvQueue, testApplauseOnTv, roomState, joinError,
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
    shuffleQueue,
    clearQueue,
    sendTimeUpdate,
    notifyPlayerEnded,
    notifyPlaybackError,
    notifyPlayerState,
    skipTrack,
  } = usePartySocket({
    roomCode: isAndroidTv || hostToken === null ? '' : roomCode,
    nickname: hostNickname,
    role: 'host',
    hostToken: hostToken ?? undefined,
    onSeekCommand: handleSeekCommand,
    onHostDemoted: handleHostDemoted,
  });

  useEffect(() => {
    if (!tokenFromUrl || !isConnected) return;
    const key = 'partytube_host_token_' + roomCode;
    try {
      localStorage.setItem(key, tokenFromUrl);
    } catch {
      try { sessionStorage.setItem(key, tokenFromUrl); } catch {}
    }
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('token');
      window.history.replaceState(null, '', url.pathname + url.search);
    } catch {}
  }, [tokenFromUrl, roomCode, isConnected]);

  const submitTvPair = React.useCallback(async (rawCode: string) => {
    const normalized = normalizeCode(rawCode).slice(0, 6);
    if (!validCode(normalized)) {
      toast.error(t('tvPairInvalid'));
      return false;
    }
    setPairingTv(true);
    try {
      const result = await pairTv(normalized);
      if (result?.ok) {
        toast.success(t('tvPairSuccess'));
        setTvPairInput('');
        setShowTvLink(false);
        return true;
      }
      toast.error(t('tvPairInvalid'));
      return false;
    } catch {
      toast.error(t('failed'));
      return false;
    } finally {
      setPairingTv(false);
    }
  }, [pairTv, t]);

  useEffect(() => {
    if (!isConnected || !pairFromUrl || autoPairedRef.current === pairFromUrl) return;
    autoPairedRef.current = pairFromUrl;
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('pair');
      window.history.replaceState(null, '', url.pathname + url.search);
    } catch {}
    void submitTvPair(pairFromUrl);
  }, [isConnected, pairFromUrl, submitTvPair]);

  if (joinError || hostToken === '') return <><Header /><main className="max-w-md mx-auto text-center p-8">
    <p role="alert">{t(joinError === 'ROOM_NOT_FOUND' ? 'missing' : 'badHost')}</p>
    <Link className="secondary mt-4" href="/">{t('home')}</Link>
  </main></>;

  const tvPath = issuedDisplayToken ? `/display/${encodeURIComponent(roomCode)}#${issuedDisplayToken}` : '';
  const tvLink = tvPath && typeof window !== 'undefined' ? new URL(tvPath, window.location.origin).href : '';
  const tvCount = members.filter((member) => member.role === 'display').length;

  return (
    <div className="min-h-screen bg-party-canvas flex flex-col">
      <Header
        roomCode={roomCode}
        guestCount={guestCount}
        isConnected={isConnected}
        isHost={true}
        onOpenQR={() => setShowQRModal(true)}
        onOpenMembers={() => setShowMembersModal(true)}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 min-w-0 flex flex-col space-y-3.5">
          <div className="flex gap-2 justify-between items-center">
            <h1 className="text-xl font-semibold truncate">{roomState?.title || roomCode}</h1>
            <button className="secondary shrink-0" onClick={() => setShowMembersModal(true)}><Users size={16} />{t('membersTitle')}</button>
          </div>
          {isPlaybackOwner ? (
            <HostPlayer ref={player} reaction={reaction} title={roomState?.title}
              currentTrack={currentTrack}
              initialPlayback={playbackDevice?.checkpoint}
              playbackCommand={playbackCommand}
              karaoke={settings.karaoke}
              hideVideo={settings.hideVideo}
              skipIntro={settings.skipIntro}
              endApplause={settings.endApplause}
              hasNext={queue.length > 0 || Boolean(roomState?.autoDj)}
              nextTrack={queue[0] ?? null}
              nextSinger={queue[0]?.singer || queue[0]?.addedBy}
              onEnded={notifyPlayerEnded}
              onSkip={skipTrack}
              onError={notifyPlaybackError}
              onTimeUpdate={sendTimeUpdate}
              onPlaybackState={notifyPlayerState}
              seekRequest={remoteSeekRequest}
              roomCode={roomCode}
            />
          ) : (
            <TvController key={currentTrack?.id} track={currentTrack} device={playbackDevice} tvCount={tvCount} connected={isConnected}
              isPlaying={isPlaying} currentTime={currentTime} duration={duration}
              onPlayPause={() => controlPlayback(isPlaying ? 'paused' : 'playing')} onSeek={seekTrack} onSkip={skipTrack} />
          )}

          <div className="host-tools">
            <button disabled={!isConnected} onClick={() => { setSearchModalTab('songs'); setShowSearchModal(true); }}
              className="primary">
              <Plus className="h-4 w-4" aria-hidden="true" /> {t('addSongBtn')}
            </button>
            <button disabled={!isConnected} onClick={() => { setSearchModalTab('playlists'); setShowSearchModal(true); }}
              className="flex min-h-11 items-center gap-2 rounded-xl bg-party-control px-3 text-sm disabled:opacity-50">
              <ListVideo className="h-4 w-4 text-party-accent" aria-hidden="true" /> {t('ytPlaylistsTitle')}
            </button>
            <button onClick={() => setShowQRModal(true)}
              className="flex min-h-11 items-center gap-2 rounded-xl bg-party-control px-3 text-sm">
              <QrCode className="h-4 w-4 text-party-muted" aria-hidden="true" /> {t('showQRBtn')}
            </button>
            {isPlaybackOwner && <button className="secondary" onClick={() => player.current?.toggleFullscreen()}><Maximize size={16} /> {t('tvFullscreen')}</button>}
            {isConnected && playbackDevice?.role === 'display' && playbackDevice.socketId &&
              <button className="secondary" onClick={showQrOnTv}><QrCode size={16} />{t('remoteQR')}</button>}
            {isConnected && playbackDevice?.role === 'display' && playbackDevice.socketId && (
              <button
                type="button"
                aria-pressed={showTvQueue}
                onClick={() => toggleTvQueue(!showTvQueue)}
                className={`secondary ${showTvQueue ? '!border-party-accent/40 !bg-party-selected !text-party-accent' : ''}`}
              >
                <ListMusic size={16} />{t('tvQueueOverlayBtn')}
              </button>
            )}
            <button type="button" onClick={() => setShowTvLink(true)} disabled={!isConnected || !tvPath}
              className="flex min-h-11 items-center gap-2 rounded-xl bg-party-control px-3 text-sm disabled:opacity-50">
              <Monitor className="h-4 w-4 text-party-soft" aria-hidden="true" />
              {t('openTvScreen')}{tvCount > 0 ? ` (${tvCount})` : ''}
            </button>
            <button
              type="button"
              disabled={!isConnected}
              aria-pressed={settings.hideVideo}
              onClick={() => updateSettings({ ...settings, hideVideo: !settings.hideVideo })}
              className={`flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm disabled:opacity-50 ${
                settings.hideVideo ? 'bg-party-selected text-party-accent border border-party-accent/40' : 'bg-party-control'
              }`}
            >
              {settings.hideVideo ? <Video className="h-4 w-4" aria-hidden="true" /> : <VideoOff className="h-4 w-4 text-party-soft" aria-hidden="true" />}
              {t(settings.hideVideo ? 'showMvBtn' : 'hideMvBtn')}
            </button>
            <div className="contents">
              <button onClick={() => setShowSettings(true)} disabled={!isConnected}
                className="flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm hover:bg-party-control disabled:opacity-50">
                <Settings className="h-4 w-4" aria-hidden="true" /> {t('partySettings')}
              </button>
              <button disabled={!isConnected} onClick={() => setShowPlaylists(true)}
                className="flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm hover:bg-party-control">
                <ListMusic className="h-4 w-4" aria-hidden="true" /> {t('savedPlaylists')}
              </button>
              <button className="secondary" disabled={!isConnected || loadingRecap} onClick={async () => {
                setLoadingRecap(true);
                try { setRecap(await getRecap()); } catch { toast.error(t('failed')); }
                finally { setLoadingRecap(false); }
              }}><ChartColumn size={17} /> {t('recap')}</button>
            </div>
          </div>
          {roomState?.autoDj && <div className="flex gap-2 items-center justify-between text-sm text-party-accent">
            <span className="truncate">Auto DJ · {roomState.autoDj}</span>
            <button className="secondary shrink-0" disabled={!isConnected} onClick={() => setAutoDj('', [])}>{t('stopDj')}</button>
          </div>}
        </div>

        <div className="lg:col-span-4 min-w-0 flex flex-col space-y-5">
          <Requests items={requests} decide={decideRequest} disabled={!isConnected} />
          <LiveQueue
            queue={queue}
            history={history}
            currentTrack={currentTrack}
            isHost={true}
            fairQueue={settings.fairQueue}
            onDisableFairQueue={isConnected ? () => updateSettings({ ...settings, fairQueue: false }) : undefined}
            onRemove={isConnected ? removeFromQueue : undefined}
            onSearch={isConnected ? () => setShowSearchModal(true) : undefined}
            blocked={!isConnected}
            onReorder={!isConnected || settings.fairQueue ? undefined : reorderQueue}
            onShuffle={!isConnected || settings.fairQueue ? undefined : shuffleQueue}
            onClear={isConnected ? clearQueue : undefined}
            onRequeue={(item) => {
              return addToQueue({
                videoId: item.videoId,
                title: item.title,
                thumbnailUrl: item.thumbnailUrl,
                channelTitle: item.channelTitle,
                durationSeconds: item.durationSeconds,
                singer: item.singer ?? undefined,
                addedBy: hostNickname,
              });
            }}
          />

          {settings.skipMode !== 'off' && currentTrack && (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-party-card p-3 text-sm">
              <span>{t('skipVoting')} {t('voteCount', { count: skipVote.voters.length, threshold: settings.skipThreshold })}</span>
              {settings.skipMode === 'host' && skipVote.voters.length >= settings.skipThreshold && (
                <button disabled={!isConnected} onClick={skipTrack} className="primary">
                  {t('confirmVotedSkip')}
                </button>
              )}
            </div>
          )}
          {(!isPlaybackOwner || currentTrack) && <div className="hidden lg:block">
            <QRCodeCard roomCode={roomCode} />
          </div>}
        </div>
      </main>

      {recap && <PartyDialog title={t('recap')} onClose={() => setRecap(undefined)}>
        <p className="text-sm text-party-soft">{t('recapDesc')}</p>
        <div className="grid grid-cols-3 gap-2 my-4 text-center">
          {[[recap.total, t('songsUnit')], [recap.unique, t('uniqueSongs')], [recap.requesters, t('requesters')]]
            .map(([n, label]) => <div className="rounded-xl py-3 bg-party-control text-xs" key={label}>
              <strong className="block text-2xl text-party-ink">{n}</strong>{label}</div>)}
        </div>
        {recap.favorites.length > 0 && <>
          <h3 className="text-party-soft mb-1">{t('repeats')}</h3>
          {recap.favorites.map((song, i) => <div key={i} className="flex justify-between gap-4 text-sm py-1">
            <span className="min-w-0 break-words">{song.title}</span><strong>×{song.plays}</strong>
          </div>)}
        </>}
        {recap.videoIds && recap.videoIds.length > 0 && (() => {
          const playlistUrl = `https://www.youtube.com/watch_videos?video_ids=${recap.videoIds.map(encodeURIComponent).join(',')}`;
          return (
            <div className="mt-4 flex flex-wrap gap-2">
              <a
                href={playlistUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="primary flex-1 justify-center text-sm"
              >
                <ExternalLink size={16} aria-hidden="true" />
                {t('openRecapYoutube')}
              </a>
              <button
                type="button"
                className="secondary text-sm"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(playlistUrl);
                    toast.success(t('recapLinkCopied'));
                  } catch {
                    toast.error(t('copyFail'));
                  }
                }}
              >
                <Copy size={16} aria-hidden="true" />
                {t('copyRecapLink')}
              </button>
            </div>
          );
        })()}
        {history.length > 0 && <h3 className="text-party-soft mt-4 mb-1">{t(history.length < recap.total ? 'latestTracks' : 'historyTab')}</h3>}
        {history.length === 0 && <p>{t('historyEmpty')}</p>}
        {history.map(item => <p className="text-sm break-words py-2 border-t border-party-line" key={item.id}>
          {item.title} <span className="text-party-soft"> · {item.addedBy}</span></p>)}
      </PartyDialog>}

      {showTvLink && tvLink && (
        <PartyDialog title={t('openTvScreen')} onClose={() => setShowTvLink(false)}>
          <form
            className="space-y-3 border-b border-party-line pb-4 mb-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submitTvPair(tvPairInput);
            }}
          >
            <label htmlFor="tv-pair-code" className="flex items-center gap-2 text-sm font-medium text-party-ink">
              <Tv className="h-4 w-4 text-party-accent" aria-hidden="true" />
              {t('tvPairCodeLabel')}
            </label>
            <p className="text-xs text-party-soft">{t('tvMultiHint')}</p>
            <div className="flex gap-2">
              <input
                id="tv-pair-code"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                placeholder={t('tvPairCodePlaceholder')}
                value={tvPairInput}
                disabled={pairingTv}
                onChange={(event) => setTvPairInput(normalizeCode(event.target.value).slice(0, 6))}
                className="field flex-1 text-center font-mono text-lg tracking-[0.22em] uppercase"
              />
              <button
                type="submit"
                disabled={pairingTv || !validCode(tvPairInput)}
                className="primary shrink-0"
              >
                {pairingTv ? <Loader2 className="h-4 w-4 animate-spin" /> : t('tvPairSubmit')}
              </button>
            </div>
          </form>

          <p className="mb-2 text-xs font-medium uppercase tracking-wider text-party-muted">{t('tvPairOrLink')}</p>
          <p className="mb-3 text-sm text-party-soft">{t('tvLinkHelp')}</p>
          <input readOnly value={tvLink} aria-label={t('tvScreenLink')} onFocus={(event) => event.target.select()}
            className="min-h-11 w-full rounded-lg bg-party-control px-3 text-sm text-party-ink" />
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={async () => {
              try {
                await navigator.clipboard.writeText(tvLink);
                toast.success(t('tvLinkCopied'));
              } catch {
                toast.info(t('selectTvLink'));
              }
            }} className="secondary">
              <Copy className="h-4 w-4" aria-hidden="true" /> {t('copyTvLink')}
            </button>
            <a href={tvPath} target="_blank" rel="noopener noreferrer"
              className="flex min-h-11 items-center rounded-lg bg-party-control px-3 text-sm">{t('openInNewTab')}</a>
          </div>
        </PartyDialog>
      )}

      {showSettings && (
        <PartySettings
          title={roomState?.title}
          settings={settings}
          onSave={updateSettings}
          onTestApplause={isConnected && playbackDevice?.role === 'display' && playbackDevice.socketId ? testApplauseOnTv : undefined}
          onClose={() => setShowSettings(false)}
        />
      )}
      {showPlaylists && (
        <SavedPlaylists history={history} upcoming={currentTrack ? [currentTrack, ...queue] : queue} onDj={setAutoDj} onRestore={restorePlaylist} onClose={() => setShowPlaylists(false)} />
      )}

      {showQRModal && (
        <QRCodeCard
          roomCode={roomCode}
          onClose={() => setShowQRModal(false)}
        />
      )}

      {showMembersModal && (
        <MembersModal
          onGrant={isConnected ? setCoHost : undefined}
          onTransferHost={isConnected ? transferHost : undefined}
          onClose={() => setShowMembersModal(false)}
          members={members}
        />
      )}

      {showSearchModal && (
        <PartyDialog title={t('addSongHostModal')} onClose={() => setShowSearchModal(false)}>
          <div className="mb-3 grid grid-cols-2 gap-1.5 rounded-xl bg-party-canvas p-1 border border-party-line" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={searchModalTab === 'songs'}
              onClick={() => setSearchModalTab('songs')}
              className={`flex min-h-10 items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors ${
                searchModalTab === 'songs' ? 'bg-party-selected text-party-accent' : 'text-party-soft hover:text-party-ink'
              }`}
            >
              <Search className="h-4 w-4" aria-hidden="true" />
              {t('searchTab')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={searchModalTab === 'playlists'}
              onClick={() => setSearchModalTab('playlists')}
              className={`flex min-h-10 items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors ${
                searchModalTab === 'playlists' ? 'bg-party-selected text-party-accent' : 'text-party-soft hover:text-party-ink'
              }`}
            >
              <ListVideo className="h-4 w-4" aria-hidden="true" />
              {t('ytPlaylistsTitle')}
            </button>
          </div>

          <div hidden={searchModalTab !== 'songs'}>
            <SearchBar karaoke={settings.karaoke} focusOnOpen
              unavailableVideos={settings.unlimitedQueue ? undefined : new Set(queue.map(track => track.videoId))}
              requested={settings.unlimitedQueue ? undefined : new Set(requests.map(track => track.videoId))} playing={currentTrack?.videoId} blocked={!isConnected}
              onAddSong={(song) => addToQueue({ ...song, addedBy: hostNickname })}
              onQueuePlaylist={(tracks) => {
                restorePlaylist(tracks);
                setShowSearchModal(false);
              }}
            />
          </div>
          <div hidden={searchModalTab !== 'playlists'}>
            <YouTubePlaylistSearch
              isHost
              karaoke={settings.karaoke}
              unavailableVideos={settings.unlimitedQueue ? undefined : new Set(queue.map(track => track.videoId))}
              requested={settings.unlimitedQueue ? undefined : new Set(requests.map(track => track.videoId))}
              playing={currentTrack?.videoId}
              blocked={!isConnected}
              onAddSong={(song) => addToQueue({ ...song, addedBy: hostNickname })}
              onQueuePlaylist={(tracks) => {
                restorePlaylist(tracks);
                setShowSearchModal(false);
              }}
              onStartAutoDj={(name, tracks) => {
                setAutoDj(name, tracks);
                setShowSearchModal(false);
              }}
            />
          </div>
          <div className="mt-4 flex justify-end border-t border-party-line pt-3">
            <button onClick={() => setShowSearchModal(false)}
              className="min-h-11 rounded-lg bg-party-control px-4 text-sm">
              {t('finishSearch')}
            </button>
          </div>
        </PartyDialog>
      )}
    </div>
  );
}
