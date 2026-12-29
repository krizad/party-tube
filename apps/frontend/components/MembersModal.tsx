'use client';

import type { RoomMember } from '@partytube/shared-types';
import { useTranslation } from '@/lib/i18n';
import { PartyDialog } from './PartyDialog';

interface Props {
  members: RoomMember[];
  onClose: () => void;
  onGrant?: (id: string, enabled: boolean) => void;
}

export function MembersModal({ members, onClose, onGrant }: Props) {
  const { t } = useTranslation();
  return <PartyDialog title={t('membersTitle') + ' · ' + members.length} onClose={onClose}>
    {onGrant && <p className="text-sm text-party-soft mb-3">{t('cohostHint')}</p>}
    {members.map(m => <div key={m.socketId} className="flex gap-3 items-center py-2 border-t border-party-line">
      <div className="flex-1 min-w-0">
        <p className="break-words">{m.nickname}</p>
        <small className="text-party-soft">{t(m.isHost ? 'hostBadge' : m.coHost ? 'cohost' : m.role === 'display' ? 'tvScreen' : 'guestBadge')}
          {m.requesterId && ' · ' + m.requesterId.slice(0, 4)}</small>
      </div>
      {onGrant && m.role === 'guest' && <button className="secondary" onClick={() => onGrant(m.socketId, !m.coHost)}>
        {t(m.coHost ? 'revoke' : 'grant')}</button>}
    </div>)}
  </PartyDialog>;
}
