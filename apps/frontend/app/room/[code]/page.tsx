'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ListMusic, ListVideo, Search, UserRound, X, Mic2, Loader2 } from 'lucide-react';
import { guestLimit, reactions, type GetRoomResponseDto, type QueueItem } from '@partytube/shared-types';
import { usePartySocket } from '@/hooks/usePartySocket';
import { Header } from '@/components/Header';
import { LiveQueue } from '@/components/LiveQueue';
import { SearchBar } from '@/components/SearchBar';
import { YouTubePlaylistSearch } from '@/components/YouTubePlaylistSearch';
import { NicknameModal } from '@/components/NicknameModal';
import { MembersModal } from '@/components/MembersModal';
import { QRCodeCard } from '@/components/QRCodeCard';
import { Requests } from '@/components/Requests';
import { formatDuration } from '@/lib/utils';
import { getRoom, RoomUnavailable } from '@/lib/api';
import { validCode, waitMinutes } from '@/lib/party';
import { useTranslation } from '@/lib/i18n';
import { toast } from 'sonner';

const tabs = [
  { key: 'searchTab', icon: Search },
  { key: 'playlistTab', icon: ListVideo },
  { key: 'queueTab', icon: ListMusic },
  { key: 'mine', icon: UserRound },
] as const;
type Tab = typeof tabs[number]['key'];

export default function GuestRoomPage() {
  const code = useParams<{ code: string }>().code.toUpperCase();
  return <GuestRoom key={code} code={code} />;
}

function GuestRoom({ code }: { code: string }) {
  const { t } = useTranslation();
  const router = useRouter();
  const [room, setRoom] = useState<GetRoomResponseDto>();
  const [failure, setFailure] = useState<'missing' | 'offline'>();
  const [attempt, setAttempt] = useState(0);
  const [nickname, setNickname] = useState('');
  const [dialog, setDialog] = useState<'name' | 'members' | 'qr'>();
  const [tab, setTab] = useState<Tab>('searchTab');
  const [preview, setPreview] = useState<number>();
  const [cooldown, setCooldown] = useState(false);
  const notified = useRef('');
  const scroll = useRef<Record<Tab, number>>({ searchTab: 0, playlistTab: 0, queueTab: 0, mine: 0 });
  const storage = 'partytube_name_' + code;

  useEffect(() => {
    if (!validCode(code)) { setFailure('missing'); return; }
    let active = true;
    setFailure(undefined);
    getRoom(code).then(data => {
      if (!active) return;
      setRoom(data);
      try { setNickname(sessionStorage.getItem(storage) || ''); } catch {}
    }).catch(err => { if (active) setFailure(err instanceof RoomUnavailable ? 'missing' : 'offline'); });
    return () => { active = false; };
  }, [code, attempt, storage]);

  const handleHostTransferred = useCallback(({ roomCode: targetCode, hostToken }: { roomCode: string; hostToken: string }) => {
    const key = 'partytube_host_token_' + targetCode;
    try {
      localStorage.setItem(key, hostToken);
    } catch {
      try { sessionStorage.setItem(key, hostToken); } catch {}
    }
    toast.success(t('hostReceivedToast'));
    window.location.replace(`/host/${encodeURIComponent(targetCode)}?token=${encodeURIComponent(hostToken)}`);
  }, [t]);

  const socket = usePartySocket({ roomCode: code, nickname, role: 'guest', onHostTransferred: handleHostTransferred });
  const { me, settings, queue, currentTrack, requests, isConnected, currentTime, duration, skipVote } = socket;
  const owns = (track: QueueItem) => !!me?.requesterId && track.requesterId === me.requesterId;
  const requested = requests.filter(owns);
  const position = queue.findIndex(owns);
  const count = requested.length + queue.filter(owns).length;
  const remaining = socket.isPlaying && socket.playbackDevice?.socketId ? duration - currentTime : 0;
  const eta = position < 0 ? null : waitMinutes(queue, position, remaining);
  const unlimited = settings.unlimitedQueue;
  const blocked = !isConnected || (!unlimited && count >= guestLimit);
  const next = position === 0 ? queue[0].id : '';
  useEffect(() => {
    if (next && next !== notified.current) {
      notified.current = next;
      toast.success(t('nextUp'), { description: queue[0].title, duration: 6000 });
    }
  }, [next, queue, t]);
  useEffect(() => { setPreview(undefined); }, [currentTrack?.id]);
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown(false), 1300);
    return () => clearTimeout(timer);
  }, [cooldown]);

  function go(key: Tab) {
    scroll.current[tab] = window.scrollY;
    setTab(key);
    requestAnimationFrame(() => window.scrollTo(0, key === tab ? 0 : scroll.current[key]));
  }

  const edit = () => router.replace('/?code=' + encodeURIComponent(code));
  if (failure || socket.joinError) return <><Header /><main className="mx-auto max-w-sm px-5 pt-20 text-center space-y-4">
    <h1 className="text-xl" role="alert">{t(failure ?? 'missing')}</h1>
    {failure === 'offline' && <button className="primary w-full" onClick={() => setAttempt(attempt + 1)}>{t('retry')}</button>}
    <button className="secondary w-full" onClick={edit}>{t('editCode')}</button>
  </main></>;
  if (!room) return <main className="grid min-h-dvh place-content-center gap-3 text-center"><Loader2 className="animate-spin mx-auto" />{t('tvConnecting')}</main>;
  const namePrompt = <NicknameModal title={room.title || code} initial={nickname}
    onClose={() => nickname ? setDialog(undefined) : edit()}
    onConfirm={name => {
      try { sessionStorage.setItem(storage, name); } catch {}
      setNickname(name);
      setDialog(undefined);
    }} />;
  if (!nickname) return namePrompt;

  const commit = (value: string) => { socket.seekTrack(Number(value)); setPreview(undefined); };
  const close = () => setDialog(undefined);
  return <>
    <Header roomCode={code} guestCount={socket.guestCount} isConnected={isConnected}
      onOpenMembers={() => setDialog('members')} onOpenQR={() => setDialog('qr')} />
    {dialog === 'name' && namePrompt}
    {dialog === 'members' && <MembersModal members={socket.members} onClose={close} />}
    {dialog === 'qr' && <QRCodeCard roomCode={code} onClose={close} />}
    <main className="guest-shell">
      <div className="flex items-center justify-between gap-2">
        <h1 className="truncate font-semibold">{room.title}</h1>
        <span className="text-xs shrink-0 text-party-soft">{unlimited ? t('quotaUnlimited', { count }) : t('quota', { count, limit: guestLimit })}</span>
      </div>
      {currentTrack && <section className="playing">
        <div className="flex justify-between gap-2 items-center text-sm">
          <span className="text-party-accent">{t(socket.isPlaying ? 'nowPlaying' : 'pausePlayback')}</span>
          <span className="truncate text-party-soft">{currentTrack.singer || currentTrack.addedBy}</span>
        </div>
        <h2 className="font-semibold line-clamp-2 break-words">{currentTrack.title}</h2>
        <div className="flex items-center gap-2 text-xs tabular-nums mt-1">
          {formatDuration(preview ?? currentTime)}
          {settings.guestSeek ? <input className="flex-1 min-w-0 min-h-11" type="range" aria-label={t('playbackPosition')}
            min={0} max={duration || 1} value={preview ?? currentTime} disabled={!isConnected || !duration}
            onChange={e => setPreview(Number(e.target.value))}
            onPointerUp={e => commit(e.currentTarget.value)} onPointerCancel={() => setPreview(undefined)}
            onKeyUp={e => { if (preview !== undefined) commit(e.currentTarget.value); }} />
            : <progress className="min-w-0 flex-1 h-1.5" value={currentTime} max={duration || 1} />}
          {formatDuration(duration)}
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-1">
          <div className="flex">{reactions.map(emoji => <button key={emoji} className="icon-btn text-xl"
            disabled={cooldown || !isConnected} aria-label={t('sendReaction') + ' ' + emoji}
            onClick={() => { socket.sendReaction(emoji); setCooldown(true); }}>{emoji}</button>)}</div>
          {settings.skipMode !== 'off' && <button className="secondary !text-xs" onClick={socket.voteSkip} disabled={!isConnected}
            aria-pressed={socket.hasSkipVote}>{t(socket.hasSkipVote ? 'voteUndo' : 'skipVoting')} {skipVote.voters.length}/{settings.skipThreshold}</button>}
        </div>
      </section>}
      {isConnected && !socket.playbackDevice?.socketId && <p role="status" className="text-party-bright text-sm">{t('noPlayer')}</p>}
      {tab !== 'mine' && (position >= 0 || requested.length > 0) && <button className="my-status" onClick={() => go('mine')}>
        <Mic2 size={19} /><span className="flex-1 truncate text-left">{position >= 0
          ? t('position', { n: position + 1 }) + (eta ? ' · ' + t('eta', { n: eta }) : '') + ' · ' + queue[position].title
          : t('waiting') + ' · ' + requested[0].title}</span>→</button>}
      {socket.declined && <div className="flex items-center gap-1 text-party-bright text-sm" role="status">
        <p className="flex-1 break-words min-w-0">{t('declined', { title: socket.declined.title })}</p>
        <button className="icon-btn" onClick={socket.clearDeclined} aria-label={t('close')}><X size={18} /></button>
      </div>}
      {me?.coHost && <p className="text-party-soft text-sm">{t('cohost')} · {t('cohostHint')}</p>}
      {me?.coHost && <Requests items={requests} decide={socket.decideRequest} disabled={!isConnected} />}
      <div hidden={tab !== 'searchTab'}>
        {!unlimited && count >= guestLimit && <p className="text-sm mb-2 text-party-bright">{t('limit')}</p>}
        <SearchBar firstSong={!currentTrack && !queue.length && !count} karaoke={settings.karaoke} defaultSinger={nickname} needsApproval={settings.guestApproval && !me?.coHost}
          unavailableVideos={unlimited ? undefined : new Set(queue.map(item => item.videoId))} requested={unlimited ? undefined : new Set(requests.map(item => item.videoId))}
          playing={currentTrack?.videoId} blocked={blocked} playlistBlocked={!isConnected}
          onAddSong={item => socket.addToQueue({ ...item, addedBy: nickname })}
          onQueuePlaylist={socket.restorePlaylist} />
      </div>
      <div hidden={tab !== 'playlistTab'}>
        {!unlimited && count >= guestLimit && <p className="text-sm mb-2 text-party-bright">{t('limit')}</p>}
        <YouTubePlaylistSearch
          karaoke={settings.karaoke}
          defaultSinger={nickname}
          needsApproval={settings.guestApproval && !me?.coHost}
          unavailableVideos={unlimited ? undefined : new Set(queue.map(item => item.videoId))}
          requested={unlimited ? undefined : new Set(requests.map(item => item.videoId))}
          playing={currentTrack?.videoId}
          blocked={blocked}
          playlistBlocked={!isConnected}
          onAddSong={item => socket.addToQueue({ ...item, addedBy: nickname })}
          onQueuePlaylist={socket.restorePlaylist}
        />
      </div>
      {tab === 'mine' && <>
        <div className="flex justify-between items-center gap-2">
          <span className="truncate">{nickname} <small className="text-party-muted">{me?.requesterId?.slice(0, 4)}</small></span>
          <button className="secondary shrink-0" onClick={() => setDialog('name')}>{t('changeName')}</button>
        </div>
        {requested.map(item => <div className="queue-row" key={item.id}>
          <div className="min-w-0 flex-1"><p className="break-words">{item.title}</p><small className="text-party-bright">{t('waiting')}</small></div>
          <button className="icon-btn" disabled={!isConnected} aria-label={t('removeTooltip') + ' ' + item.title} onClick={() => socket.removeFromQueue(item.id)}><X size={19} /></button>
        </div>)}
      </>}
      {tab !== 'searchTab' && tab !== 'playlistTab' && <LiveQueue key={tab} queue={queue} history={socket.history}
        mine={tab === 'mine'} isHost={me?.coHost} requesterId={me?.requesterId} remaining={remaining}
        onSearch={() => go('searchTab')} blocked={blocked}
        onRemove={isConnected ? socket.removeFromQueue : undefined}
        onReorder={tab === 'queueTab' && isConnected && me?.coHost && !settings.fairQueue ? socket.reorderQueue : undefined}
        onShuffle={tab === 'queueTab' && isConnected && me?.coHost && !settings.fairQueue ? socket.shuffleQueue : undefined}
        onClear={tab === 'queueTab' && isConnected && me?.coHost ? socket.clearQueue : undefined}
        onRequeue={({ videoId, title, channelTitle, thumbnailUrl, durationSeconds }) =>
          socket.addToQueue({ videoId, title, channelTitle, thumbnailUrl, durationSeconds, addedBy: nickname, singer: settings.karaoke ? nickname : undefined })} />}
    </main>
    <nav className="guest-nav">{tabs.map(({ key, icon: Icon }) =>
      <button key={key} aria-current={tab === key ? 'page' : undefined} onClick={() => go(key)}>
        <Icon size={20} />{t(key)}{key === 'queueTab' ? ' (' + queue.length + ')' : ''}
      </button>)}</nav>
  </>;
}
