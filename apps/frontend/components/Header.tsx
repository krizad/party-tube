'use client';

import { ThemeToggle } from './Theme';
import Image from 'next/image';
import { Users, QrCode, Languages } from 'lucide-react';
import Link from 'next/link';
import { useTranslation } from '@/lib/i18n';

interface HeaderProps {
  roomCode?: string;
  guestCount?: number;
  isConnected?: boolean;
  isHost?: boolean;
  onOpenQR?: () => void;
  onOpenMembers?: () => void;
}

export function Header({ roomCode, guestCount, isConnected, isHost, onOpenQR, onOpenMembers }: HeaderProps) {
  const { language, setLanguage, t } = useTranslation();
  return (
    <header className="sticky top-0 z-40 border-b border-party-line bg-party-canvas">
      <div className="mx-auto flex max-w-7xl items-center gap-0 px-2 py-2 min-[360px]:gap-1 min-[360px]:px-3 sm:gap-3 sm:px-6">
        <Link href="/" aria-label="PartyTube" className="flex min-h-11 items-center gap-2 mr-auto">
          <Image src="/icon.svg" width={34} height={34} alt="" unoptimized />
          <span className={`text-xl font-bold tracking-tight ${roomCode ? 'hidden sm:block' : ''}`}>PartyTube</span>
        </Link>
        {isHost && <span className="hidden md:inline text-sm text-party-soft">{t('hostBadge')}</span>}
        {roomCode && <>
          <button onClick={onOpenQR} title={t('scanQR')} className="flex min-h-11 items-center gap-1 rounded-xl bg-party-card px-2 sm:gap-2 sm:px-3 font-mono tracking-wider text-party-ink">
            <QrCode size={17} />{roomCode}
          </button>
          <button onClick={onOpenMembers} aria-label={t('membersTitle')} className="flex items-center min-h-11 gap-1 px-1 text-sm sm:gap-1.5 sm:px-2">
            <span className={`w-2 h-2 rounded-full ${isConnected ? 'bg-party-success' : 'bg-party-danger'}`} />
            <Users size={17} />{guestCount}
          </button>
        </>}
        <ThemeToggle />
        <button className="icon-btn gap-1 text-sm" aria-label={language === 'th' ? 'English' : 'ภาษาไทย'}
          onClick={() => setLanguage(language === 'th' ? 'en' : 'th')}>
          <Languages size={17} className="hidden sm:block" />{language === 'th' ? 'EN' : 'TH'}
        </button>
      </div>
      {roomCode && !isConnected && <p className="bg-party-selected text-party-bright py-1 text-sm text-center" role="status">{t('reconnect')}</p>}
    </header>
  );
}
