'use client';

import { useState } from 'react';
import type { QueueItem } from '@partytube/shared-types';
import { ArrowUp, ArrowDown, MoreHorizontal, Trash2, RotateCcw, ListMusic, History, Music2 } from 'lucide-react';
import Image from 'next/image';
import { formatDuration } from '@/lib/utils';
import { waitMinutes } from '@/lib/party';
import { useTranslation } from '@/lib/i18n';
import { PartyDialog } from './PartyDialog';

interface Props {
  queue: QueueItem[];
  history?: QueueItem[];
  currentTrack?: QueueItem | null;
  isHost?: boolean;
  requesterId?: string;
  remaining?: number;
  mine?: boolean;
  blocked?: boolean;
  onRemove?: (id: string) => void;
  onReorder?: (from: number, to: number) => void;
  onRequeue?: (song: QueueItem) => void;
  onSearch?: () => void;
}

export function LiveQueue({ queue, history = [], currentTrack, isHost, requesterId, remaining = 0,
  mine, blocked, onRemove, onReorder, onRequeue, onSearch }: Props) {
  const { t } = useTranslation();
  const [past, setPast] = useState(false);
  const [selected, select] = useState('');
  const index = queue.findIndex(item => item.id === selected);
  const song = queue[index];
  const owns = (item: QueueItem) => !!requesterId && item.requesterId === requesterId;
  const items = (past ? history : queue).filter(item => !mine || owns(item));
  const canEdit = (item: QueueItem) => isHost || owns(item);

  return <section className="queue-panel">
    <div className="flex gap-2 items-center justify-between border-b border-party-line pb-2">
      <h2 className="font-semibold">{t(past ? 'historyTab' : mine ? 'mine' : 'upNext')} · {items.length}</h2>
      {onRequeue && <button onClick={() => setPast(!past)} className="secondary">
        {past ? <ListMusic size={17} /> : <History size={17} />}{t(past ? 'queueTab' : 'historyTab')}
      </button>}
    </div>
    {!past && currentTrack && <div className="mt-3 rounded-xl bg-party-control p-3">
      <p className="text-sm text-party-accent">{t('nowPlaying')} · {currentTrack.addedBy}</p>
      <h3 className="line-clamp-2 break-words">{currentTrack.title}</h3>
    </div>}
    {!items.length && <div className="text-center py-8 text-sm text-party-soft">
      <p>{t(past ? 'historyEmpty' : mine ? 'emptyMine' : 'queueEmpty')}</p>
      {!past && onSearch && <button className="secondary mt-3" onClick={onSearch}>{t('addSongBtn')}</button>}
    </div>}
    <div className="queue-list">
      {items.map((item, i) => {
        const pos = mine ? queue.indexOf(item) : i;
        const eta = !past && owns(item) ? waitMinutes(queue, pos, remaining) : null;
        return <div className="queue-row" key={item.id}>
          {!past && <span className="text-sm tabular-nums text-party-muted">{pos + 1}</span>}
          <div className="artwork">
            {item.thumbnailUrl ? <Image src={item.thumbnailUrl} alt="" fill className="object-cover" unoptimized /> : <Music2 size={18} />}
            <span>{formatDuration(item.durationSeconds)}</span>
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="line-clamp-2 break-words text-sm font-medium">{item.title}</h3>
            <p className="text-xs text-party-soft break-words">{owns(item) ? t('you') : item.addedBy}
              {item.singer && ' · ' + t('sungBy', { name: item.singer })}</p>
            {eta !== null && <p className="text-xs text-party-soft">{t('eta', { n: eta })}</p>}
          </div>
          {past ? <button className="icon-btn" disabled={blocked} onClick={() => onRequeue?.(item)}
            aria-label={t('requeueBtn') + ' ' + item.title} title={t('requeueBtn')}><RotateCcw size={18} /></button>
            : canEdit(item) && <button className="icon-btn" aria-label={t('showMore') + ' ' + item.title}
              onClick={() => select(item.id)}><MoreHorizontal size={22} /></button>}
        </div>;
      })}
    </div>
    {song && canEdit(song) && <PartyDialog title={song.title} onClose={() => select('')}>
      <div className="grid gap-2">
        {onReorder && <>
          <button className="secondary" disabled={!index} onClick={() => { onReorder(index, index - 1); select(''); }}><ArrowUp size={18} />{t('moveUp')}</button>
          <button className="secondary" disabled={index === queue.length - 1} onClick={() => { onReorder(index, index + 1); select(''); }}><ArrowDown size={18} />{t('moveDown')}</button>
        </>}
        <button className="secondary !text-party-danger" disabled={!onRemove} onClick={() => { onRemove?.(song.id); select(''); }}>
          <Trash2 size={18} />{t('removeTooltip')}
        </button>
      </div>
    </PartyDialog>}
  </section>;
}
