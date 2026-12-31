'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, BookOpen, Infinity as InfinityIcon, Mic2, Music2, Radio, Tv, Monitor, X, Loader2, History } from 'lucide-react';
import { roomPresets, type RoomPreset } from '@partytube/shared-types';
import { createRoom, getRoom, RoomUnavailable } from '@/lib/api';
import { readList, saveList, roomKey, type RecentRoom, normalizeCode, validCode } from '@/lib/party';
import { useTranslation } from '@/lib/i18n';
import { Header } from '@/components/Header';
import { PartyDialog } from '@/components/PartyDialog';
import { UsageGuide } from '@/components/UsageGuide';

const icons = { friends: Music2, karaoke: Mic2, event: Radio, free: InfinityIcon };

export default function LandingPage() {
  const router = useRouter();
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const [tvPairCode, setTvPairCode] = useState('');
  const [recent, setRecent] = useState<RecentRoom[]>([]);
  const [title, setTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [preset, setPreset] = useState<RoomPreset>('friends');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setRecent(readList<RecentRoom>(roomKey).filter(r => validCode(r.code)));
    const params = new URLSearchParams(window.location.search);
    const edit = params.get('code');
    if (edit) setCode(normalizeCode(edit).slice(0, 6));
    const tv = params.get('tv');
    if (tv) {
      const normalized = normalizeCode(tv).slice(0, 6);
      if (validCode(normalized)) setTvPairCode(normalized);
    }
  }, []);

  async function join(value: string, host = false) {
    if (busy) return;
    setCode(value);
    if (!validCode(value)) return setError(t('invalid'));
    setBusy(true);
    setError('');
    try {
      await getRoom(value);
      if (host && !(localStorage.getItem('partytube_host_token_' + value) || sessionStorage.getItem('partytube_host_token_' + value))) {
        setError(t('badHost'));
        setBusy(false);
        return;
      }
      const pairSuffix = host && tvPairCode ? `?pair=${encodeURIComponent(tvPairCode)}` : '';
      router.push('/' + (host ? 'host' : 'room') + '/' + value + pairSuffix);
    } catch (err) {
      setError(t(err instanceof RoomUnavailable ? 'missing' : 'offline'));
      setBusy(false);
    }
  }

  async function create() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const room = await createRoom(title.trim() || undefined, preset);
      try {
        localStorage.setItem('partytube_host_token_' + room.code, room.hostToken);
      } catch {
        sessionStorage.setItem('partytube_host_token_' + room.code, room.hostToken);
      }
      const pairSuffix = tvPairCode ? `?pair=${encodeURIComponent(tvPairCode)}` : '';
      router.push('/host/' + room.code + pairSuffix);
    } catch {
      setError(t('createFail'));
      setBusy(false);
    }
  }

  return (
    <>
      <Header />
      <main>
        <section className="landing">
          <div className="lead">
            <div className="record" aria-hidden="true" />
            <h1>{t('hero')}</h1>
            <p>{t('intro')}</p>
            <a
              href="#how-to-use"
              className="secondary mt-5 inline-flex items-center gap-2 text-sm"
            >
              <BookOpen className="h-4 w-4 text-party-accent" aria-hidden="true" />
              {t('guideJumpLink')}
            </a>
          </div>
          <div className="w-full min-w-0">
            {tvPairCode ? (
              <section className="panel space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-party-selected text-party-accent">
                      <Tv className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div>
                      <h2 className="font-semibold text-party-ink">
                        {t('tvPairReadyTitle', { code: `${tvPairCode.slice(0, 3)} ${tvPairCode.slice(3)}` })}
                      </h2>
                      <p className="text-sm text-party-soft">{t('tvPairReadyDesc')}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="shrink-0 text-xs font-medium text-party-soft hover:text-party-ink"
                    onClick={() => setTvPairCode('')}
                  >
                    {t('tvPairClear')}
                  </button>
                </div>
                <button
                  disabled={busy}
                  className="primary w-full"
                  type="button"
                  onClick={() => { setError(''); setCreating(true); }}
                >
                  <Tv size={18} /> {t('tvPairCreateNow')}
                </button>
                {recent.some(r => r.host) && (
                  <div className="border-t border-party-line pt-3">
                    <p className="mb-1 text-xs font-medium text-party-soft">{t('tvPairOrRecentHost')}</p>
                    {recent.filter(r => r.host).map(r => (
                      <button
                        key={r.code}
                        type="button"
                        disabled={busy}
                        onClick={() => join(r.code, true)}
                        className="flex w-full items-center justify-between rounded-lg px-2 py-2.5 text-left hover:bg-party-control"
                      >
                        <span className="min-w-0 truncate font-medium">{r.title}</span>
                        <span className="ml-2 shrink-0 font-mono text-xs text-party-accent">{r.code}</span>
                      </button>
                    ))}
                  </div>
                )}
                {error && <p role="alert" className="error">{error}</p>}
              </section>
            ) : (
              <form className="panel space-y-3" onSubmit={e => { e.preventDefault(); void join(code); }}>
                <label htmlFor="room-code" className="block text-sm font-medium">{t('roomCodeLabel')}</label>
                <input id="room-code" autoCapitalize="characters" autoComplete="off" spellCheck={false} placeholder="JLGYZ7"
                  className="field text-center font-mono !text-3xl tracking-[.22em] uppercase" value={code} disabled={busy}
                  onChange={e => { setCode(normalizeCode(e.target.value).slice(0, 12)); setError(''); }} />
                {!creating && error && <p role="alert" className="error">{error}</p>}
                <button disabled={busy || !code} className="primary w-full">
                  {busy && !creating ? <Loader2 className="animate-spin" /> : <>{t('join')} <ArrowRight size={18} /></>}
                </button>
                <button disabled={busy} className="secondary w-full" type="button" onClick={() => { setError(''); setCreating(true); }}>
                  <Tv size={18} /> {t('create')}
                </button>
                <Link href="/tv" className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg text-sm text-party-soft hover:bg-party-control hover:text-party-ink">
                  <Monitor size={16} /> {t('tvModeLink')}
                </Link>
              </form>
            )}
            {!tvPairCode && recent.length > 0 && <section className="mt-6">
              <h2 className="flex items-center gap-2 text-sm text-party-soft"><History size={16} />{t('recent')}</h2>
              {recent.map(r => <div className="flex items-center border-b border-party-line" key={r.code + r.host}>
                <button className="min-w-0 flex-1 text-left py-3" disabled={busy} onClick={() => join(r.code, r.host)}>
                  <span className="block truncate">{r.title}</span>
                  <span className="text-sm text-party-muted">{r.code} · {t(r.host ? 'hostBadge' : 'guestBadge')}</span>
                </button>
                <button className="icon-btn" aria-label={t('forget') + ' ' + r.title} onClick={() => {
                  const rest = recent.filter(item => item !== r);
                  saveList(roomKey, rest);
                  setRecent(rest);
                }}><X size={16} /></button>
              </div>)}
            </section>}
          </div>
        </section>
        <UsageGuide
          onStartPreset={(selectedPreset) => {
            setPreset(selectedPreset);
            setError('');
            setCreating(true);
          }}
        />
      </main>
      {creating && <PartyDialog title={t('create')} onClose={() => { if (!busy) { setCreating(false); setError(''); } }}>
        <form className="space-y-3" onSubmit={e => { e.preventDefault(); void create(); }}>
          <input className="field" aria-label={t('partyNamePlaceholder')} value={title} onChange={e => setTitle(e.target.value)}
            maxLength={50} placeholder={t('partyNamePlaceholder')} />
          {(Object.keys(roomPresets) as RoomPreset[]).map(key => {
            const Icon = icons[key];
            return <label key={key} className="preset">
              <Icon size={21} className="shrink-0 text-party-soft" />
              <span className="flex-1">{t(key)}<small className="block text-party-soft">{t(`${key}Hint` as const)}</small></span>
              <input type="radio" name="preset" checked={preset === key} onChange={() => setPreset(key)} />
            </label>;
          })}
          <p className="text-sm text-party-muted">{t('presetHint')}</p>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary w-full" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : t('launchHostBtn')}</button>
        </form>
      </PartyDialog>}
    </>
  );
}
