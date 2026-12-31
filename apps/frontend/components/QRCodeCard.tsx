'use client';

import { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Copy, Check } from 'lucide-react';
import { useTranslation } from '@/lib/i18n';
import { PartyDialog } from './PartyDialog';

export function JoinCode({ roomCode, large = false, compact = false }: { roomCode: string; large?: boolean; compact?: boolean }) {
  const [origin, setOrigin] = useState('');
  const { t } = useTranslation();
  useEffect(() => setOrigin(location.origin), []);
  if (compact) {
    return (
      <div className="tv-code-compact">
        {origin && <QRCodeSVG value={origin + '/room/' + roomCode} size={112} level="M" marginSize={2} title={t('scanTitle')} />}
        <div className="text-left">
          <p className="text-xs text-party-soft">{t('scanTitle')}</p>
          <span className="font-mono font-bold tracking-widest text-party-accent">{roomCode}</span>
        </div>
      </div>
    );
  }
  return <div className={large ? 'tv-code' : 'join-code'}>
    {origin && <QRCodeSVG value={origin + '/room/' + roomCode} size={320} level="M" marginSize={4} title={t('scanTitle')} />}
    <div><p>{t('scanTitle')}</p><span className="font-mono font-bold tracking-widest text-party-accent">{roomCode}</span></div>
  </div>;
}

export function QRCodeCard({ roomCode, onClose }: { roomCode: string; onClose?: () => void }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [fallback, setFallback] = useState('');
  const content = <div className="flex flex-col items-center gap-4 text-center">
    <JoinCode roomCode={roomCode} />
    <button className="secondary" onClick={async () => {
      const url = location.origin + '/room/' + roomCode;
      try {
        await navigator.clipboard.writeText(url);
        setCopied(true);
        setTimeout(() => setCopied(false), 2500);
      } catch { setFallback(url); }
    }}>{copied ? <Check size={16} /> : <Copy size={16} />}{t(copied ? 'copied' : 'copyBtn')}</button>
    {fallback && <label className="w-full text-sm">{t('copyFail')}<input className="field" readOnly value={fallback} onFocus={e => e.target.select()} /></label>}
  </div>;
  return onClose ? <PartyDialog title={t('join')} onClose={onClose}>{content}</PartyDialog> : <section className="panel">{content}</section>;
}
