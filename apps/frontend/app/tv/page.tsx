'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { QRCodeSVG } from 'qrcode.react';
import { RefreshCw, Settings, Tv, Wifi, WifiOff } from 'lucide-react';
import type { TvPairCodePayload, TvPairedPayload } from '@partytube/shared-types';
import { useTranslation } from '@/lib/i18n';

const WS_URL = process.env.NEXT_PUBLIC_WS_URL || 'http://localhost:3001';

declare global {
  interface Window {
    PartyTubeAndroid?: {
      openSettings?: () => void;
      reload?: () => void;
      getServerUrl?: () => string;
      isAndroidTv?: () => boolean;
    };
  }
}

export default function TvPairPage() {
  const { t, language, setLanguage } = useTranslation();
  const socketRef = useRef<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [pairCode, setPairCode] = useState<string>('');
  const [expiresAt, setExpiresAt] = useState<number>(0);
  const [pairedTitle, setPairedTitle] = useState<string>('');
  const [origin, setOrigin] = useState<string>('');
  const [isAndroidApp, setIsAndroidApp] = useState(false);

  const requestNewCode = useCallback(() => {
    const socket = socketRef.current;
    if (!socket?.connected) return;
    socket.emit('tv:register_pair');
  }, []);

  useEffect(() => {
    setOrigin(window.location.origin);
    setIsAndroidApp(Boolean(window.PartyTubeAndroid?.isAndroidTv?.()));

    const socket = io(WS_URL, {
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 8000,
    });
    socketRef.current = socket;

    const offline = () => socket.disconnect();
    const online = () => {
      if (!socket.connected) socket.connect();
    };
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    if (!navigator.onLine) offline();

    socket.on('connect', () => {
      setConnected(true);
      socket.emit('tv:register_pair');
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('tv:pair_code', (payload: TvPairCodePayload) => {
      setPairCode(payload.code);
      setExpiresAt(payload.expiresAt);
    });

    socket.on('tv:paired', (payload: TvPairedPayload) => {
      setPairedTitle(payload.title || payload.roomCode);
      const nextUrl = `/display/${encodeURIComponent(payload.roomCode)}?tv=1#${payload.displayToken}`;
      window.location.replace(nextUrl);
    });

    return () => {
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', online);
      socket.disconnect();
      socketRef.current = null;
    };
  }, []);

  // Refresh pairing code automatically right before expiration.
  useEffect(() => {
    if (!expiresAt || !connected) return;
    const msLeft = expiresAt - Date.now() - 15_000;
    const timer = setTimeout(() => {
      requestNewCode();
    }, Math.max(1000, msLeft));
    return () => clearTimeout(timer);
  }, [expiresAt, connected, requestNewCode]);

  const formattedCode = pairCode ? `${pairCode.slice(0, 3)} ${pairCode.slice(3)}` : '··· ···';
  const pairQrUrl = origin && pairCode ? `${origin}/?tv=${encodeURIComponent(pairCode)}` : '';

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col justify-between gap-6 bg-party-canvas px-6 py-6 sm:px-12 sm:py-10">
      <header className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-party-accent text-party-canvas">
            <Tv className="h-7 w-7" aria-hidden="true" />
          </div>
          <div>
            <p className="text-2xl font-bold tracking-tight text-party-ink">PartyTube</p>
            <p className="text-sm text-party-soft">{t('tvModeTitle')}</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span
            role="status"
            className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium ${
              connected
                ? 'border-party-line bg-party-card text-party-success'
                : 'border-party-line bg-party-card text-party-danger'
            }`}
          >
            {connected ? <Wifi className="h-4 w-4" aria-hidden="true" /> : <WifiOff className="h-4 w-4" aria-hidden="true" />}
            {pairedTitle ? t('tvPairConnected') : connected ? t('tvPairWaiting') : t('tvConnecting')}
          </span>
          <button
            type="button"
            className="secondary"
            onClick={() => setLanguage(language === 'th' ? 'en' : 'th')}
          >
            {language === 'th' ? 'EN' : 'ไทย'}
          </button>
        </div>
      </header>

      <section className="grid grid-cols-1 items-center gap-8 rounded-3xl border border-party-line bg-party-card p-6 sm:p-10 lg:grid-cols-12">
        <div className="flex flex-col items-center justify-center lg:col-span-5">
          <div className="rounded-3xl bg-white p-5 shadow-lg">
            {pairQrUrl ? (
              <QRCodeSVG value={pairQrUrl} size={260} level="M" marginSize={2} title={t('tvPairCodeTitle')} />
            ) : (
              <div className="grid h-[260px] w-[260px] place-items-center text-sm text-neutral-500">
                {t('tvConnecting')}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col items-center text-center lg:col-span-7 lg:items-start lg:text-left">
          <p className="text-sm font-semibold uppercase tracking-[0.2em] text-party-soft">
            {t('tvPairCodeTitle')}
          </p>
          <div
            className="mt-3 rounded-2xl border border-party-line bg-party-canvas px-8 py-4 font-mono text-5xl font-bold tracking-[0.22em] text-party-accent sm:text-7xl"
            aria-live="polite"
          >
            {formattedCode}
          </div>

          <div className="mt-6 space-y-2 text-base text-party-soft sm:text-xl">
            <p>{t('tvPairStep1')}</p>
            <p>{t('tvPairStep2')}</p>
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3 lg:justify-start">
            <button
              type="button"
              onClick={requestNewCode}
              disabled={!connected}
              className="secondary px-5 py-3 text-base"
            >
              <RefreshCw className="h-5 w-5" aria-hidden="true" />
              {t('tvPairRefresh')}
            </button>
            {isAndroidApp && (
              <button
                type="button"
                onClick={() => window.PartyTubeAndroid?.openSettings?.()}
                className="secondary px-5 py-3 text-base"
              >
                <Settings className="h-5 w-5" aria-hidden="true" />
                {t('tvPairServerSettings')}
              </button>
            )}
          </div>
        </div>
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-2 text-sm text-party-muted">
        <span>{origin ? `${origin}/tv` : ''}</span>
        <span>{t('tvPairHelp')}</span>
      </footer>
    </main>
  );
}
