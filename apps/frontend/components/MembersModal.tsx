'use client';

import { useState } from 'react';
import { Crown } from 'lucide-react';
import type { RoomMember } from '@partytube/shared-types';
import { useTranslation } from '@/lib/i18n';
import { PartyDialog } from './PartyDialog';

interface Props {
  members: RoomMember[];
  onClose: () => void;
  onGrant?: (id: string, enabled: boolean) => void;
  onTransferHost?: (id: string) => void;
}

export function MembersModal({ members, onClose, onGrant, onTransferHost }: Props) {
  const { t } = useTranslation();
  const [confirmTransferId, setConfirmTransferId] = useState<string | null>(null);
  return <PartyDialog title={t('membersTitle') + ' · ' + members.length} onClose={onClose}>
    {onGrant && <p className="text-sm text-party-soft mb-3">{t('cohostHint')}</p>}
    {confirmTransferId && <p className="text-sm text-party-bright mb-3">{t('transferHostHint')}</p>}
    {members.map(m => <div key={m.socketId} className="flex gap-3 items-center py-2 border-t border-party-line">
      <div className="flex-1 min-w-0">
        <p className="break-words">{m.nickname}</p>
        <small className="text-party-soft">{t(m.isHost ? 'hostBadge' : m.coHost ? 'cohost' : m.role === 'display' ? 'tvScreen' : 'guestBadge')}
          {m.requesterId && ' · ' + m.requesterId.slice(0, 4)}</small>
      </div>
      {m.role === 'guest' && (onGrant || onTransferHost) && (
        onTransferHost && confirmTransferId === m.socketId ? (
          <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
            <button className="primary" onClick={() => {
              onTransferHost(m.socketId);
              setConfirmTransferId(null);
              onClose();
            }}>{t('confirmTransferHost')}</button>
            <button className="secondary" onClick={() => setConfirmTransferId(null)}>
              {t('cancelTransfer')}</button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
            {onGrant && <button className="secondary" onClick={() => onGrant(m.socketId, !m.coHost)}>
              {t(m.coHost ? 'revoke' : 'grant')}</button>}
            {onTransferHost && <button className="secondary" onClick={() => setConfirmTransferId(m.socketId)}>
              <Crown size={15} aria-hidden="true" /> {t('transferHost')}</button>}
          </div>
        )
      )}
    </div>)}
  </PartyDialog>;
}
