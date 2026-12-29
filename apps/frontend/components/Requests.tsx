import { useEffect, useState } from 'react';
import type { QueueItem } from '@partytube/shared-types';
import { useTranslation } from '@/lib/i18n';

export function Requests({ items, decide, disabled }: {
  items: QueueItem[];
  decide: (id: string, approved: boolean) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const [pending, setPending] = useState<string>();
  const waiting = items.some(item => item.id === pending);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setPending(undefined), 5000);
    return () => clearTimeout(timer);
  }, [pending, waiting]);
  if (!items.length) return null;
  return <section className="panel space-y-2">
    <h2 className="font-semibold">{t('pendingRequests')} ({items.length})</h2>
    {items.map(item => <div key={item.id} className="border-t border-party-line pt-3">
      <p className="break-words text-sm">{item.title}</p>
      <small className="text-party-soft break-words">{item.addedBy} {item.singer && ' · ' + t('sungBy', { name: item.singer })}</small>
      <div className="mt-2 flex gap-2">
        <button disabled={disabled || waiting} onClick={() => { setPending(item.id); decide(item.id, true); }} className="primary">{t('approveRequest')}</button>
        <button disabled={disabled || waiting} onClick={() => { setPending(item.id); decide(item.id, false); }} className="secondary">{t('rejectRequest')}</button>
      </div>
    </div>)}
  </section>;
}
