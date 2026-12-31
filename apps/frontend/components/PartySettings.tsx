'use client';

import { useState } from 'react';
import { ChevronDown, Volume2 } from 'lucide-react';
import type { RoomSettings } from '@partytube/shared-types';
import { useTranslation } from '@/lib/i18n';
import { playEndApplause } from '@/lib/soundEffects';
import { PartyDialog } from './PartyDialog';

interface Props {
  settings: RoomSettings;
  onSave: (settings: RoomSettings) => void;
  onTestApplause?: () => void;
  onClose: () => void;
}

export function PartySettings({ settings, onSave, onTestApplause, onClose }: Props) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(settings);
  const basic = ['karaoke', 'hideVideo', 'skipIntro', 'endApplause', 'fairQueue', 'unlimitedQueue'] as const;
  const permissions = ['guestApproval', 'guestSeek'] as const;

  function toggle(key: typeof basic[number] | typeof permissions[number]) {
    if (key === 'endApplause') {
      return (
        <div key={key} className="flex min-h-11 items-center justify-between gap-2 rounded-lg bg-party-control px-3 py-2 text-sm">
          <label className="flex flex-1 cursor-pointer items-center justify-between gap-3">
            <span>{t(key)}</span>
            <input
              type="checkbox"
              checked={draft[key]}
              className="h-5 w-5 shrink-0 accent-party-accent"
              onChange={(event) => setDraft({ ...draft, [key]: event.target.checked })}
            />
          </label>
          <button
            type="button"
            onClick={() => {
              playEndApplause();
              onTestApplause?.();
            }}
            className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-md border border-party-line bg-party-card px-2.5 text-xs font-medium text-party-accent hover:bg-party-hover"
            title={t('testApplause')}
          >
            <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
            {t('testApplause')}
          </button>
        </div>
      );
    }
    return (
      <label key={key} className="flex min-h-11 cursor-pointer items-center justify-between gap-4 rounded-lg bg-party-control px-3 py-2 text-sm">
        {t(key === 'karaoke' ? 'karaokeMode' : key)}
        <input type="checkbox" checked={draft[key]} className="h-5 w-5 shrink-0 accent-party-accent"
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
        <details className="group rounded-lg border border-party-line px-3">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
            {t('guestControlsAndVoting')}
            <ChevronDown className="h-4 w-4 group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="space-y-3 pb-3">
            {permissions.map(toggle)}
            <label className="grid gap-1 text-sm">
              {t('skipVoting')}
              <select value={draft.skipMode} className="min-h-11 rounded-lg bg-party-control px-3"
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
                  className="min-h-11 rounded-lg bg-party-control px-3" />
              </label>
            )}
          </div>
        </details>
        <button type="submit" className="primary w-full">
          {t('saveSettings')}
        </button>
      </form>
    </PartyDialog>
  );
}
