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
    <main className="mx-auto flex h-dvh w-full max-w-6xl flex-col justify-between gap-3 overflow-hidden bg-party-canvas px-5 py-4 sm:px-8 sm:py-5">
      <header className="flex shrink-0 items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-party-accent text-party-canvas">
            <Tv className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <p className="text-lg font-bold leading-tight tracking-tight text-party-ink sm:text-xl">PartyTube</p>
            <p className="text-xs text-party-soft sm:text-sm">{t('tvModeTitle')}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span
            role="status"
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium sm:text-sm ${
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
            className="secondary min-h-9 px-3 py-1.5 text-xs sm:text-sm"
            onClick={() => setLanguage(language === 'th' ? 'en' : 'th')}
          >
            {language === 'th' ? 'EN' : 'ไทย'}
          </button>
        </div>
      </header>

      {/* Android TV WebView often uses 960x540 CSS px at 2x DPI, so switch to 2-column at sm (640px) */}
      <section className="grid min-h-0 flex-1 grid-cols-1 items-center gap-5 rounded-3xl border border-party-line bg-party-card p-5 sm:grid-cols-12 sm:gap-7 sm:p-7">
        <div className="flex flex-col items-center justify-center sm:col-span-5">
          <div className="aspect-square w-[min(44dvh,230px)] max-w-full rounded-2xl bg-white p-3 shadow-lg">
            {pairQrUrl ? (
              <QRCodeSVG value={pairQrUrl} size={256} level="M" marginSize={2} className="h-full w-full" title={t('tvPairCodeTitle')} />
            ) : (
              <div className="grid h-full w-full place-items-center text-sm text-neutral-500">
                {t('tvConnecting')}
              </div>
            )}
          </div>
        </div>

        <div className="flex min-w-0 flex-col items-center text-center sm:col-span-7 sm:items-start sm:text-left">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-party-soft sm:text-sm">
            {t('tvPairCodeTitle')}
          </p>
          <div
            className="mt-2 rounded-2xl border border-party-line bg-party-canvas px-5 py-2.5 font-mono text-[clamp(2rem,8dvh,4.25rem)] font-bold leading-none tracking-[0.2em] text-party-accent sm:px-7 sm:py-3.5"
            aria-live="polite"
          >
            {formattedCode}
          </div>

          <div className="mt-4 space-y-1.5 text-sm text-party-soft sm:text-base">
            <p>{t('tvPairStep1')}</p>
            <p>{t('tvPairStep2')}</p>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5 sm:justify-start">
            <button
              type="button"
              onClick={requestNewCode}
              disabled={!connected}
              className="secondary px-4 py-2 text-sm"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              {t('tvPairRefresh')}
            </button>
            {isAndroidApp && (
              <button
                type="button"
                onClick={() => window.PartyTubeAndroid?.openSettings?.()}
                className="secondary px-4 py-2 text-sm"
              >
                <Settings className="h-4 w-4" aria-hidden="true" />
                {t('tvPairServerSettings')}
              </button>
            )}
          </div>
        </div>
      </section>

      <footer className="hidden shrink-0 items-center justify-between gap-2 text-xs text-party-muted sm:flex">
        <span>{origin ? `${origin}/tv` : ''}</span>
        <span>{t('tvPairHelp')}</span>
      </footer>
    </main>
  );
}
