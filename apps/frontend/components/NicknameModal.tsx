'use client';

import React, { useState } from 'react';
import { PartyDialog } from './PartyDialog';
import { User } from 'lucide-react';
import { useTranslation } from '@/lib/i18n';

interface NicknameModalProps {
  title: string;
  initial: string;
  onClose: () => void;
  onConfirm: (nickname: string) => void;
}

export const NicknameModal: React.FC<NicknameModalProps> = ({
  title, initial, onClose,
  onConfirm,
}) => {
  const { t } = useTranslation();
  const [name, setName] = useState(initial);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed) {
      onConfirm(trimmed);
    }
  };

  return (
    <PartyDialog title={title} onClose={onClose}>
        <p className="text-sm text-party-soft mb-5 leading-relaxed">
          {t('modalDesc')}
        </p>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="relative">
            <User className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-party-muted" />
            <input
              type="text"
              required
              maxLength={20}
              data-initial-focus=""
              aria-label={t('namePlaceholder')}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('namePlaceholder')}
              className="w-full pl-10 pr-4 py-2.5 bg-party-canvas text-party-ink placeholder-party-muted rounded-xl border border-party-edge focus:outline-none focus:border-party-accent text-base font-medium"
            />
          </div>

          <button
            type="submit"
            disabled={!name.trim()}
            className="primary w-full"
          >
            {t('enterPartyBtn')}
          </button>
        </form>
    </PartyDialog>
  );
};
