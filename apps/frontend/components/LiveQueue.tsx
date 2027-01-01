'use client';

import { useEffect, useRef, useState } from 'react';
import type { QueueItem } from '@partytube/shared-types';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowUp,
  ArrowUpToLine,
  ArrowDown,
  Check,
  GripVertical,
  MoreHorizontal,
  Shuffle,
  Trash2,
  RotateCcw,
  ListMusic,
  History,
  Music2,
} from 'lucide-react';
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
  fairQueue?: boolean;
  onDisableFairQueue?: () => void;
  requesterId?: string;
  remaining?: number;
  mine?: boolean;
  blocked?: boolean;
  onRemove?: (id: string) => void;
  onReorder?: (from: number, to: number) => void;
  onShuffle?: () => void;
  onClear?: () => void;
  onRequeue?: (song: QueueItem) => boolean | void;
  onSearch?: () => void;
}

interface RowProps {
  item: QueueItem;
  pos: number;
  past: boolean;
  eta: number | null;
  owned: boolean;
  canEdit: boolean;
  draggable: boolean;
  blocked?: boolean;
  requeued?: boolean;
  onRequeue?: (song: QueueItem) => boolean | void;
  onSelect: (id: string) => void;
}

function SortableQueueRow({
  item,
  pos,
  past,
  eta,
  owned,
  canEdit,
  draggable,
  blocked,
  requeued,
  onRequeue,
  onSelect,
}: RowProps) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled: !draggable,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 20 : undefined,
    opacity: isDragging ? 0.85 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`queue-row ${isDragging ? 'rounded-lg bg-party-control shadow-lg' : ''}`}
    >
      {draggable && (
        <button
          type="button"
          className="flex h-10 w-7 shrink-0 cursor-grab items-center justify-center rounded text-party-muted hover:text-party-ink active:cursor-grabbing touch-none"
          aria-label={t('dragHandle')}
          {...attributes}
          {...listeners}
        >
          <GripVertical size={17} aria-hidden="true" />
        </button>
      )}
      {!past && <span className="text-sm tabular-nums text-party-muted">{pos + 1}</span>}
      <div className="artwork">
        {item.thumbnailUrl ? <Image src={item.thumbnailUrl} alt="" fill className="object-cover" unoptimized /> : <Music2 size={18} />}
        <span>{formatDuration(item.durationSeconds)}</span>
      </div>
      <div className="min-w-0 flex-1">
        <h3 className="line-clamp-2 break-words text-sm font-medium">{item.title}</h3>
        <p className="text-xs text-party-soft break-words">
          {owned ? t('you') : item.addedBy}
          {item.singer && ' · ' + t('sungBy', { name: item.singer })}
        </p>
        {eta !== null && <p className="text-xs text-party-soft">{t('eta', { n: eta })}</p>}
      </div>
      {past ? (
        <button
          className="icon-btn"
          disabled={blocked || requeued}
          onClick={() => onRequeue?.(item)}
          aria-label={t(requeued ? 'addedToQueue' : 'requeueBtn') + ' ' + item.title}
          title={t(requeued ? 'addedToQueue' : 'requeueBtn')}
        >
          {requeued ? <Check size={18} className="text-party-accent" /> : <RotateCcw size={18} />}
        </button>
      ) : (
        canEdit && (
          <button
            className="icon-btn"
            aria-label={t('showMore') + ' ' + item.title}
            onClick={() => onSelect(item.id)}
          >
            <MoreHorizontal size={22} />
          </button>
        )
      )}
    </div>
  );
}

export function LiveQueue({
  queue,
  history = [],
  currentTrack,
  isHost,
  fairQueue,
  onDisableFairQueue,
  requesterId,
  remaining = 0,
  mine,
  blocked,
  onRemove,
  onReorder,
  onShuffle,
  onClear,
  onRequeue,
  onSearch,
}: Props) {
  const { t } = useTranslation();
  const [past, setPast] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [selected, select] = useState('');
  const [recentlyRequeued, setRecentlyRequeued] = useState<Set<string>>(() => new Set());
  const requeueTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    const timers = requeueTimersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const handleRequeue = (item: QueueItem) => {
    if (blocked || recentlyRequeued.has(item.id)) return;
    const added = onRequeue?.(item);
    if (added === false) return;
    setRecentlyRequeued((prev) => {
      const next = new Set(prev);
      next.add(item.id);
      return next;
    });
    const prevTimer = requeueTimersRef.current.get(item.id);
    if (prevTimer) clearTimeout(prevTimer);
    const timer = setTimeout(() => {
      requeueTimersRef.current.delete(item.id);
      setRecentlyRequeued((prev) => {
        if (!prev.has(item.id)) return prev;
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    }, 2500);
    requeueTimersRef.current.set(item.id, timer);
  };
  const index = queue.findIndex((item) => item.id === selected);
  const song = queue[index];
  const owns = (item: QueueItem) => !!requesterId && item.requesterId === requesterId;
  const items = (past ? history : queue).filter((item) => !mine || owns(item));
  const canEdit = (item: QueueItem) => Boolean(isHost || owns(item));
  const canDrag = Boolean(!past && !mine && onReorder && items.length > 1);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const handleDragEnd = (event: DragEndEvent) => {
    if (!onReorder) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = queue.findIndex((item) => item.id === active.id);
    const to = queue.findIndex((item) => item.id === over.id);
    if (from >= 0 && to >= 0 && from !== to) {
      onReorder(from, to);
    }
  };

  return (
    <section className="queue-panel">
      <div className="flex gap-2 items-center justify-between border-b border-party-line pb-2">
        <h2 className="font-semibold">{t(past ? 'historyTab' : mine ? 'mine' : 'upNext')} · {items.length}</h2>
        {onRequeue && (
          <button onClick={() => setPast(!past)} className="secondary">
            {past ? <ListMusic size={17} /> : <History size={17} />}
            {t(past ? 'queueTab' : 'historyTab')}
          </button>
        )}
      </div>

      {!past && !mine && isHost && queue.length > 0 && (onShuffle || onClear) && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          {confirmClear && onClear ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-party-line bg-party-canvas px-3 py-2 text-xs">
              <span className="text-party-bright">{t('clearQueueConfirm', { count: queue.length })}</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={blocked}
                  onClick={() => {
                    onClear();
                    setConfirmClear(false);
                  }}
                  className="primary !min-h-8 !px-2.5 !py-1 text-xs"
                >
                  {t('clearQueue')}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="secondary !min-h-8 !px-2.5 !py-1 text-xs"
                >
                  {t('cancelTransfer')}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {onShuffle && queue.length > 1 && (
                <button
                  type="button"
                  disabled={blocked}
                  onClick={onShuffle}
                  className="secondary !min-h-9 !px-3 text-xs"
                >
                  <Shuffle size={14} aria-hidden="true" />
                  {t('shuffleQueue')}
                </button>
              )}
              {onClear && (
                <button
                  type="button"
                  disabled={blocked}
                  onClick={() => setConfirmClear(true)}
                  className="secondary !min-h-9 !px-3 text-xs"
                >
                  <Trash2 size={14} aria-hidden="true" />
                  {t('clearQueue')}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {!past && !mine && isHost && fairQueue && onDisableFairQueue && queue.length > 1 && (
        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-party-line bg-party-canvas px-3 py-2 text-xs text-party-soft">
          <span>{t('fairQueueReorderHint')}</span>
          <button
            type="button"
            disabled={blocked}
            onClick={onDisableFairQueue}
            className="shrink-0 font-medium text-party-accent hover:underline disabled:opacity-50"
          >
            {t('disableFairQueueToDrag')}
          </button>
        </div>
      )}

      {!past && currentTrack && (
        <div className="mt-3 rounded-xl bg-party-control p-3">
          <p className="text-sm text-party-accent">{t('nowPlaying')} · {currentTrack.addedBy}</p>
          <h3 className="line-clamp-2 break-words">{currentTrack.title}</h3>
        </div>
      )}

      {!items.length && (
        <div className="text-center py-8 text-sm text-party-soft">
          <p>{t(past ? 'historyEmpty' : mine ? 'emptyMine' : 'queueEmpty')}</p>
          {!past && onSearch && <button className="secondary mt-3" onClick={onSearch}>{t('addSongBtn')}</button>}
        </div>
      )}

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={items.map((item) => item.id)} strategy={verticalListSortingStrategy}>
          <div className="queue-list">
            {items.map((item, i) => {
              const pos = mine ? queue.indexOf(item) : i;
              const eta = !past && owns(item) ? waitMinutes(queue, pos, remaining) : null;
              return (
                <SortableQueueRow
                  key={item.id}
                  item={item}
                  pos={pos}
                  past={past}
                  eta={eta}
                  owned={owns(item)}
                  canEdit={canEdit(item)}
                  draggable={canDrag}
                  blocked={blocked}
                  requeued={recentlyRequeued.has(item.id)}
                  onRequeue={handleRequeue}
                  onSelect={select}
                />
              );
            })}
          </div>
        </SortableContext>
      </DndContext>

      {song && canEdit(song) && (
        <PartyDialog title={song.title} onClose={() => select('')}>
          <div className="grid gap-2">
            {onReorder && (
              <>
                {index > 0 && (
                  <button className="primary" onClick={() => { onReorder(index, 0); select(''); }}>
                    <ArrowUpToLine size={18} />{t('playNext')}
                  </button>
                )}
                <button className="secondary" disabled={!index} onClick={() => { onReorder(index, index - 1); select(''); }}>
                  <ArrowUp size={18} />{t('moveUp')}
                </button>
                <button className="secondary" disabled={index === queue.length - 1} onClick={() => { onReorder(index, index + 1); select(''); }}>
                  <ArrowDown size={18} />{t('moveDown')}
                </button>
              </>
            )}
            <button className="secondary !text-party-danger" disabled={!onRemove} onClick={() => { onRemove?.(song.id); select(''); }}>
              <Trash2 size={18} />{t('removeTooltip')}
            </button>
          </div>
        </PartyDialog>
      )}
    </section>
  );
}
