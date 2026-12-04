'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { RoomSettings } from '@partytube/shared-types';
import { useTranslation } from '@/lib/i18n';
import { PartyDialog } from './PartyDialog';

interface Props {
  settings: RoomSettings;
  onSave: (settings: RoomSettings) => void;
  onClose: () => void;
}

export function PartySettings({ settings, onSave, onClose }: Props) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(settings);
  const basic = ['karaoke', 'fairQueue'] as const;
  const permissions = ['guestApproval', 'guestSeek'] as const;

  function toggle(key: typeof basic[number] | typeof permissions[number]) {
    return (
      <label key={key} className="flex min-h-11 cursor-pointer items-center justify-between gap-4 rounded-lg bg-party-cardHover px-3 py-2 text-sm">
        {t(key === 'karaoke' ? 'karaokeMode' : key)}
        <input type="checkbox" checked={draft[key]} className="h-5 w-5 shrink-0 accent-party-neonPurple"
          onChange={(event) => setDraft({ ...draft, [key]: event.target.checked })} />
      </label>
    );
  }

  return (
    <PartyDialog title={t('partySettings')} onClose={onClose}>
      <form className="space-y-3" onSubmit={(event) => {
        event.preventDefault();
        onSave({ ...draft, skipThreshold: draft.skipThreshold || settings.skipThreshold });
        onClose();
      }}>
        {basic.map(toggle)}
        <details className="group rounded-lg border border-party-glowBorder px-3">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
            {t('guestControlsAndVoting')}
            <ChevronDown className="h-4 w-4 group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="space-y-3 pb-3">
            {permissions.map(toggle)}
            <label className="grid gap-1 text-sm">
              {t('skipVoting')}
              <select value={draft.skipMode} className="min-h-11 rounded-lg bg-party-cardHover px-3"
                onChange={(event) => setDraft({ ...draft, skipMode: event.target.value as RoomSettings['skipMode'] })}>
                <option value="off">{t('voteOff')}</option>
                <option value="auto">{t('voteAuto')}</option>
                <option value="host">{t('voteHost')}</option>
              </select>
            </label>
            {draft.skipMode !== 'off' && (
              <label className="grid gap-1 text-sm">
                {t('voteThreshold')}
                <input type="number" min={1} max={100} value={draft.skipThreshold || ''}
                  onChange={(event) => setDraft({ ...draft, skipThreshold: Number(event.target.value) })}
                  className="min-h-11 rounded-lg bg-party-cardHover px-3" />
              </label>
            )}
          </div>
        </details>
        <button type="submit" className="min-h-11 w-full rounded-lg bg-party-neonPurple px-3 py-2 text-sm font-semibold">
          {t('saveSettings')}
        </button>
      </form>
    </PartyDialog>
  );
}
