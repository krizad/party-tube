'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Check,
  Infinity as InfinityIcon,
  Link2,
  ListVideo,
  Maximize,
  Mic2,
  Monitor,
  Play,
  QrCode,
  Radio,
  SkipForward,
  Sparkles,
  Tv,
  VideoOff,
  X,
} from 'lucide-react';
import type { RoomPreset } from '@partytube/shared-types';
import { useTranslation } from '@/lib/i18n';

interface UsageGuideProps {
  onStartPreset: (preset: RoomPreset) => void;
}

const SCENARIO_TABS = [
  { id: 'karaoke', icon: Mic2, labelKey: 'guideTabKaraoke' },
  { id: 'tv', icon: Tv, labelKey: 'guideTabTv' },
  { id: 'event', icon: Radio, labelKey: 'guideTabEvent' },
  { id: 'free', icon: InfinityIcon, labelKey: 'guideTabFree' },
] as const;

type ScenarioId = (typeof SCENARIO_TABS)[number]['id'];

export function UsageGuide({ onStartPreset }: UsageGuideProps) {
  const { t } = useTranslation();
  const baseId = useId();
  const [activeTab, setActiveTab] = useState<ScenarioId>('karaoke');
  const tabRefs = useRef<Partial<Record<ScenarioId, HTMLButtonElement | null>>>({});
  const panelRefs = useRef<Partial<Record<ScenarioId, HTMLDivElement | null>>>({});

  // Sync tab selection if browser find-in-page reveals a hidden="until-found" panel.
  useEffect(() => {
    const cleanups: Array<() => void> = [];
    for (const tab of SCENARIO_TABS) {
      const panel = panelRefs.current[tab.id];
      if (!panel) continue;
      const handleBeforeMatch = () => setActiveTab(tab.id);
      panel.addEventListener('beforematch', handleBeforeMatch);
      cleanups.push(() => panel.removeEventListener('beforematch', handleBeforeMatch));
    }
    return () => cleanups.forEach((cleanup) => cleanup());
  }, []);

  const selectTab = (id: ScenarioId, moveFocus = false) => {
    setActiveTab(id);
    const button = tabRefs.current[id];
    button?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (moveFocus) button?.focus();
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % SCENARIO_TABS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + SCENARIO_TABS.length) % SCENARIO_TABS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = SCENARIO_TABS.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    selectTab(SCENARIO_TABS[nextIndex].id, true);
  };

  const quickSteps = [
    {
      num: '01',
      icon: Tv,
      title: t('guideStep1Title'),
      desc: t('guideStep1Desc'),
    },
    {
      num: '02',
      icon: QrCode,
      title: t('guideStep2Title'),
      desc: t('guideStep2Desc'),
    },
    {
      num: '03',
      icon: Mic2,
      title: t('guideStep3Title'),
      desc: t('guideStep3Desc'),
    },
  ];

  const tips = [
    { icon: Link2, title: t('guideTip1Title'), desc: t('guideTip1Desc') },
    { icon: Maximize, title: t('guideTip2Title'), desc: t('guideTip2Desc') },
    { icon: VideoOff, title: t('guideTip3Title'), desc: t('guideTip3Desc') },
    { icon: Sparkles, title: t('guideTip4Title'), desc: t('guideTip4Desc') },
  ];

  return (
    <section
      id="how-to-use"
      aria-labelledby={`${baseId}-heading`}
      className="mx-auto w-full max-w-[1024px] scroll-mt-20 border-t border-party-line px-4 py-12 sm:px-8 sm:py-16"
    >
      <div className="mb-8 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-party-accent">
            {t('guideEyebrow')}
          </p>
          <h2 id={`${baseId}-heading`} className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            {t('guideTitle')}
          </h2>
        </div>
        <p className="max-w-md text-sm text-party-soft">{t('guideSubtitle')}</p>
      </div>

      {/* 3-step quick start */}
      <ol className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {quickSteps.map(({ num, icon: Icon, title, desc }) => (
          <li
            key={num}
            className="flex flex-col gap-3 rounded-2xl border border-party-line bg-party-card p-5"
          >
            <div className="flex items-center justify-between">
              <div className="grid h-10 w-10 place-items-center rounded-xl bg-party-selected text-party-accent">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </div>
              <span className="font-mono text-xs font-semibold tracking-widest text-party-muted">
                {num}
              </span>
            </div>
            <h3 className="text-base font-semibold text-party-ink">{title}</h3>
            <p className="text-sm leading-relaxed text-party-soft">{desc}</p>
          </li>
        ))}
      </ol>

      {/* Interactive scenario examples */}
      <div className="mt-10">
        <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
          <h3 className="text-lg font-semibold text-party-ink sm:text-xl">
            {t('guideScenariosTitle')}
          </h3>
          <p className="text-xs text-party-muted sm:text-sm">{t('guideScenariosHint')}</p>
        </div>

        <div
          role="tablist"
          aria-label={t('guideScenariosTitle')}
          className="guide-tablist flex gap-1 overflow-x-auto border-b border-party-line"
        >
          {SCENARIO_TABS.map(({ id, icon: Icon, labelKey }, index) => {
            const selected = activeTab === id;
            return (
              <button
                key={id}
                ref={(el) => { tabRefs.current[id] = el; }}
                type="button"
                role="tab"
                id={`${baseId}-tab-${id}`}
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                onClick={() => selectTab(id)}
                onKeyDown={(event) => handleTabKeyDown(event, index)}
                className="guide-tab relative flex min-h-11 shrink-0 items-center gap-2 px-4 py-2.5 text-sm font-medium text-party-soft transition-colors hover:text-party-ink"
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t(labelKey)}</span>
              </button>
            );
          })}
        </div>

        {/* Panels share one wrapper; visual styling lives on inner div for hidden="until-found" safety */}
        <div className="mt-4">
          {/* Scenario 1: Karaoke Party */}
          <div
            ref={(el) => { panelRefs.current.karaoke = el; }}
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-karaoke`}
            hidden={activeTab !== 'karaoke' ? ('until-found' as unknown as boolean) : undefined}
          >
            <div className="grid grid-cols-1 gap-6 rounded-2xl border border-party-line bg-party-card p-5 lg:grid-cols-12 lg:items-center lg:p-6">
              <div className="space-y-4 lg:col-span-6">
                <div>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-party-selected px-2.5 py-1 text-xs font-medium text-party-accent">
                    <Mic2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('karaoke')}
                  </span>
                  <h4 className="mt-2 text-lg font-bold text-party-ink">{t('guideKaraokeHeading')}</h4>
                  <p className="mt-1 text-sm leading-relaxed text-party-soft">{t('guideKaraokeLead')}</p>
                </div>
                <ol className="space-y-2.5 text-sm text-party-ink">
                  <li className="flex gap-2.5">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-party-control font-mono text-xs text-party-accent">1</span>
                    <span>{t('guideKaraokeStep1')}</span>
                  </li>
                  <li className="flex gap-2.5">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-party-control font-mono text-xs text-party-accent">2</span>
                    <span>{t('guideKaraokeStep2')}</span>
                  </li>
                  <li className="flex gap-2.5">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-party-control font-mono text-xs text-party-accent">3</span>
                    <span>{t('guideKaraokeStep3')}</span>
                  </li>
                </ol>
                <button
                  type="button"
                  className="primary"
                  onClick={() => onStartPreset('karaoke')}
                >
                  {t('guideKaraokeCta')} <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              {/* Visual example: TV Stage + Lyrics + Guest reaction */}
              <div className="lg:col-span-6" aria-hidden="true">
                <div className="overflow-hidden rounded-xl border border-party-line bg-party-canvas shadow-sm">
                  <div className="flex items-center justify-between border-b border-party-line px-3.5 py-2 text-xs text-party-soft">
                    <span className="flex items-center gap-1.5 font-medium text-party-ink">
                      <Monitor className="h-3.5 w-3.5 text-party-accent" />
                      {t('tvScreen')} · <span className="font-mono">JLGYZ7</span>
                    </span>
                    <span className="rounded-full bg-party-selected px-2 py-0.5 text-[11px] text-party-accent">
                      {t('audioOnlyBadge')}
                    </span>
                  </div>
                  <div className="relative bg-gradient-to-b from-party-selected/50 via-party-canvas to-party-canvas px-4 py-6 text-center">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-party-accent">
                      {t('nowPlaying')}
                    </p>
                    <p className="mt-0.5 truncate text-sm font-semibold text-party-ink">
                      {t('guideMockKaraokeSong')}
                    </p>
                    <div className="mt-4 space-y-1.5 rounded-xl border border-party-line bg-party-card/90 px-3 py-3">
                      <p className="text-base font-bold text-party-accent sm:text-lg">
                        {t('guideMockLyricCurrent')}
                      </p>
                      <p className="text-xs text-party-soft sm:text-sm">
                        {t('guideMockLyricNext')}
                      </p>
                    </div>
                    <div className="mt-3 flex items-center justify-between text-xs text-party-soft">
                      <span>{t('guideMockSingerNow')}</span>
                      <span>{t('guideMockSingerNext')}</span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t border-party-line bg-party-card px-3.5 py-2.5 text-xs">
                    <span className="truncate text-party-soft">{t('guideMockGuestQueue')}</span>
                    <span className="shrink-0 tracking-widest">❤️ 👏 🔥 🎤</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Scenario 2: Separate TV / Android TV */}
          <div
            ref={(el) => { panelRefs.current.tv = el; }}
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-tv`}
            hidden={activeTab !== 'tv' ? ('until-found' as unknown as boolean) : undefined}
          >
            <div className="grid grid-cols-1 gap-6 rounded-2xl border border-party-line bg-party-card p-5 lg:grid-cols-12 lg:items-center lg:p-6">
              <div className="space-y-4 lg:col-span-6">
                <div>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-party-selected px-2.5 py-1 text-xs font-medium text-party-accent">
                    <Tv className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('openTvScreen')}
                  </span>
                  <h4 className="mt-2 text-lg font-bold text-party-ink">{t('guideTvHeading')}</h4>
                  <p className="mt-1 text-sm leading-relaxed text-party-soft">{t('guideTvLead')}</p>
                </div>
                <ol className="space-y-2.5 text-sm text-party-ink">
                  <li className="flex gap-2.5">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-party-control font-mono text-xs text-party-accent">1</span>
                    <span>{t('guideTvStep1')}</span>
                  </li>
                  <li className="flex gap-2.5">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-party-control font-mono text-xs text-party-accent">2</span>
                    <span>{t('guideTvStep2')}</span>
                  </li>
                  <li className="flex gap-2.5">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-party-control font-mono text-xs text-party-accent">3</span>
                    <span>{t('guideTvStep3')}</span>
                  </li>
                </ol>
                <div className="flex flex-wrap gap-2">
                  <Link href="/tv" className="primary">
                    <Monitor className="h-4 w-4" aria-hidden="true" /> {t('tvModeLink')}
                  </Link>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => onStartPreset('friends')}
                  >
                    {t('create')}
                  </button>
                </div>
              </div>

              {/* Visual example: TV Pairing + Host Remote */}
              <div className="lg:col-span-6" aria-hidden="true">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex flex-col justify-between rounded-xl border border-party-line bg-party-canvas p-4">
                    <div className="flex items-center justify-between text-xs text-party-soft">
                      <span className="flex items-center gap-1.5 font-medium text-party-ink">
                        <Tv className="h-3.5 w-3.5 text-party-accent" />
                        /tv
                      </span>
                      <span className="rounded-full bg-party-card px-2 py-0.5 text-[11px] text-party-success">
                        {t('tvCountBadge', { count: 2 })}
                      </span>
                    </div>
                    <div className="my-4 text-center">
                      <p className="text-[11px] uppercase tracking-wider text-party-muted">
                        {t('tvPairCodeTitle')}
                      </p>
                      <p className="mt-1.5 rounded-lg border border-party-line bg-party-card py-2 font-mono text-2xl font-bold tracking-[0.2em] text-party-accent">
                        A7K 9P2
                      </p>
                    </div>
                    <p className="text-center text-[11px] text-party-soft">{t('guideMockTvHint')}</p>
                  </div>

                  <div className="flex flex-col justify-between rounded-xl border border-party-line bg-party-canvas p-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-party-ink">{t('remotePlayback')}</span>
                      <span className="text-party-success">●</span>
                    </div>
                    <div className="my-3 space-y-2">
                      <p className="truncate text-xs font-semibold text-party-ink">{t('guideMockTvTrack')}</p>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-party-control">
                        <div className="h-full w-3/5 rounded-full bg-party-accent" />
                      </div>
                      <div className="flex justify-between font-mono text-[10px] text-party-muted">
                        <span>1:48</span>
                        <span>3:42</span>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <span className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-party-accent py-1.5 text-xs font-semibold text-party-canvas">
                        <Play className="h-3 w-3" /> {t('playPlayback')}
                      </span>
                      <span className="flex items-center justify-center rounded-lg bg-party-control px-2.5 py-1.5 text-xs text-party-ink">
                        <SkipForward className="h-3.5 w-3.5" />
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Scenario 3: Moderated Event / Cafe + Auto DJ */}
          <div
            ref={(el) => { panelRefs.current.event = el; }}
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-event`}
            hidden={activeTab !== 'event' ? ('until-found' as unknown as boolean) : undefined}
          >
            <div className="grid grid-cols-1 gap-6 rounded-2xl border border-party-line bg-party-card p-5 lg:grid-cols-12 lg:items-center lg:p-6">
              <div className="space-y-4 lg:col-span-6">
                <div>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-party-selected px-2.5 py-1 text-xs font-medium text-party-accent">
                    <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('event')}
                  </span>
                  <h4 className="mt-2 text-lg font-bold text-party-ink">{t('guideEventHeading')}</h4>
                  <p className="mt-1 text-sm leading-relaxed text-party-soft">{t('guideEventLead')}</p>
                </div>
                <ol className="space-y-2.5 text-sm text-party-ink">
                  <li className="flex gap-2.5">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-party-control font-mono text-xs text-party-accent">1</span>
                    <span>{t('guideEventStep1')}</span>
                  </li>
                  <li className="flex gap-2.5">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-party-control font-mono text-xs text-party-accent">2</span>
                    <span>{t('guideEventStep2')}</span>
                  </li>
                  <li className="flex gap-2.5">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-party-control font-mono text-xs text-party-accent">3</span>
                    <span>{t('guideEventStep3')}</span>
                  </li>
                </ol>
                <button
                  type="button"
                  className="primary"
                  onClick={() => onStartPreset('event')}
                >
                  {t('guideEventCta')} <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              {/* Visual example: Request approval + Auto DJ */}
              <div className="lg:col-span-6" aria-hidden="true">
                <div className="space-y-3 rounded-xl border border-party-line bg-party-canvas p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-party-ink">{t('pendingRequests')}</span>
                    <span className="rounded-full bg-party-selected px-2 py-0.5 text-[11px] font-medium text-party-accent">
                      2 {t('songsUnit')}
                    </span>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-party-line bg-party-card px-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-party-ink">{t('guideMockReq1')}</p>
                        <p className="text-[11px] text-party-muted">{t('guideMockReq1By')}</p>
                      </div>
                      <div className="flex shrink-0 gap-1.5">
                        <span className="grid h-7 w-7 place-items-center rounded-md bg-party-accent text-party-canvas">
                          <Check className="h-3.5 w-3.5" />
                        </span>
                        <span className="grid h-7 w-7 place-items-center rounded-md bg-party-control text-party-soft">
                          <X className="h-3.5 w-3.5" />
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-party-line bg-party-card px-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-party-ink">{t('guideMockReq2')}</p>
                        <p className="text-[11px] text-party-muted">{t('guideMockReq2By')}</p>
                      </div>
                      <div className="flex shrink-0 gap-1.5">
                        <span className="grid h-7 w-7 place-items-center rounded-md bg-party-accent text-party-canvas">
                          <Check className="h-3.5 w-3.5" />
                        </span>
                        <span className="grid h-7 w-7 place-items-center rounded-md bg-party-control text-party-soft">
                          <X className="h-3.5 w-3.5" />
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-party-accent/30 bg-party-selected/70 px-3 py-2 text-xs text-party-accent">
                    <span className="flex items-center gap-1.5 truncate font-medium">
                      <ListVideo className="h-3.5 w-3.5 shrink-0" />
                      Auto DJ · {t('guideMockAutoDj')}
                    </span>
                    <span className="shrink-0 text-[11px] text-party-soft">ON</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Scenario 4: Free Queue (Unlimited) */}
          <div
            ref={(el) => { panelRefs.current.free = el; }}
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-free`}
            hidden={activeTab !== 'free' ? ('until-found' as unknown as boolean) : undefined}
          >
            <div className="grid grid-cols-1 gap-6 rounded-2xl border border-party-line bg-party-card p-5 lg:grid-cols-12 lg:items-center lg:p-6">
              <div className="space-y-4 lg:col-span-6">
                <div>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-party-selected px-2.5 py-1 text-xs font-medium text-party-accent">
                    <InfinityIcon className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('free')}
                  </span>
                  <h4 className="mt-2 text-lg font-bold text-party-ink">{t('guideFreeHeading')}</h4>
                  <p className="mt-1 text-sm leading-relaxed text-party-soft">{t('guideFreeLead')}</p>
                </div>
                <ol className="space-y-2.5 text-sm text-party-ink">
                  <li className="flex gap-2.5">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-party-control font-mono text-xs text-party-accent">1</span>
                    <span>{t('guideFreeStep1')}</span>
                  </li>
                  <li className="flex gap-2.5">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-party-control font-mono text-xs text-party-accent">2</span>
                    <span>{t('guideFreeStep2')}</span>
                  </li>
                  <li className="flex gap-2.5">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-party-control font-mono text-xs text-party-accent">3</span>
                    <span>{t('guideFreeStep3')}</span>
                  </li>
                </ol>
                <button
                  type="button"
                  className="primary"
                  onClick={() => onStartPreset('free')}
                >
                  {t('guideFreeCta')} <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              {/* Visual example: Unrestricted FIFO queue */}
              <div className="lg:col-span-6" aria-hidden="true">
                <div className="space-y-3 rounded-xl border border-party-line bg-party-canvas p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-party-ink">{t('free')}</span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-party-selected px-2 py-0.5 text-[11px] font-medium text-party-accent">
                      <InfinityIcon className="h-3 w-3" />
                      {t('guideMockFreeBadge')}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {[
                      { num: '1', label: t('guideMockFree1') },
                      { num: '2', label: t('guideMockFree2') },
                      { num: '3', label: t('guideMockFree3') },
                    ].map(({ num, label }) => (
                      <div key={num} className="flex items-center gap-3 rounded-lg border border-party-line bg-party-card px-3 py-2.5">
                        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-party-control font-mono text-xs font-semibold text-party-accent">
                          {num}
                        </span>
                        <span className="truncate text-xs font-medium text-party-ink">{label}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Pro tips */}
      <div className="mt-10">
        <h3 className="mb-4 text-lg font-semibold text-party-ink">{t('guideTipsTitle')}</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {tips.map(({ icon: Icon, title, desc }) => (
            <div
              key={title}
              className="flex items-start gap-3 rounded-xl border border-party-line bg-party-card p-4"
            >
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-party-control text-party-accent">
                <Icon className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h4 className="text-sm font-semibold text-party-ink">{title}</h4>
                <p className="mt-0.5 text-xs leading-relaxed text-party-soft sm:text-sm">{desc}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
