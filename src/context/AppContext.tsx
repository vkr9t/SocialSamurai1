import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import type {
  AutomationRule,
  BrandProfile,
  DiscoverResponse,
  Draft,
  DraftResponse,
  InboxItem,
  NotificationItem,
  Opportunity,
  PlatformType,
  ReplyTone,
  ScheduledPost,
  SocialAccount,
  SourceStatus,
  ViewTab,
} from '../types';
import {
  CREDITS,
  INITIAL_ACCOUNTS,
  INITIAL_DRAFTS,
  INITIAL_INBOX,
  INITIAL_KEYWORDS,
  INITIAL_NOTIFICATIONS,
  INITIAL_OPPORTUNITIES,
  INITIAL_PROFILE,
  INITIAL_RULES,
  INITIAL_SCHEDULED,
} from '../data/mockData';
import { PERSONALITIES } from '../components/Site/content';

export type AppEntry = 'signup' | 'login' | 'demo' | 'arena';

export type Toast = { id: number; text: string };

export interface DiscoverState {
  status: 'idle' | 'loading' | 'done' | 'error';
  /** True once the feed holds live results instead of sample data. */
  live: boolean;
  sources: SourceStatus[];
  ranAt?: string;
  error?: string;
}

export interface DraftJob {
  status: 'loading' | 'error';
  error?: string;
  /** True when the server has no API key, so retrying won't help. */
  notConfigured?: boolean;
}

interface AppContextType {
  currentView: ViewTab;
  setCurrentView: (tab: ViewTab) => void;
  onboardingComplete: boolean;
  enterApp: (destination: AppEntry) => void;
  finishOnboarding: (patch: Partial<BrandProfile>, keywords: string[]) => void;

  profile: BrandProfile;
  updateProfile: (patch: Partial<BrandProfile>) => void;
  keywords: string[];
  addKeyword: (k: string) => void;
  removeKeyword: (k: string) => void;

  accounts: SocialAccount[];
  connectAccount: (p: PlatformType) => void;
  disconnectAccount: (p: PlatformType) => void;
  anyConnected: boolean;

  opportunities: Opportunity[];
  setOpportunityStatus: (id: string, status: Opportunity['status']) => void;
  refreshOpportunities: () => void;
  discoverState: DiscoverState;
  runDiscover: () => Promise<void>;

  drafts: Draft[];
  draftJobs: Record<string, DraftJob>;
  /** The server wants an access code before it answers. */
  locked: boolean;
  unlock: (code: string) => Promise<string | null>;
  /** Ask the AI for replies in all six tones; returns them, or null on failure. */
  requestDrafts: (opportunityId: string) => Promise<DraftResponse['drafts'] | null>;
  studioFor: string | null;
  openStudio: (opportunityId: string) => void;
  closeStudio: () => void;
  saveDraft: (opportunityId: string, tone: ReplyTone, text: string) => void;
  approveDraft: (opportunityId: string, tone: ReplyTone, text: string) => void;
  discardDraft: (opportunityId: string) => void;

  scheduled: ScheduledPost[];
  schedulePost: (p: Omit<ScheduledPost, 'id'>) => void;
  removePost: (id: string) => void;

  inbox: InboxItem[];
  markRead: (id: string) => void;

  notifications: NotificationItem[];
  markAllNotificationsRead: () => void;

  rules: AutomationRule[];
  toggleRule: (id: string) => void;

  credits: number;
  creditsMax: number;
  earnCredits: (score: number) => number;

  pricingOpen: boolean;
  setPricingOpen: (v: boolean) => void;

  toasts: Toast[];
  toast: (text: string) => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const nowLabel = () => new Date().toLocaleString(undefined, { hour: 'numeric', minute: '2-digit' });

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentView, setView] = useState<ViewTab>('landing');
  const [onboardingComplete, setOnboardingComplete] = useState(true);
  const [profile, setProfile] = useState<BrandProfile>(INITIAL_PROFILE);
  const [keywords, setKeywords] = useState<string[]>(INITIAL_KEYWORDS);
  const [accounts, setAccounts] = useState<SocialAccount[]>(INITIAL_ACCOUNTS);
  const [opportunities, setOpportunities] = useState<Opportunity[]>(INITIAL_OPPORTUNITIES);
  const [drafts, setDrafts] = useState<Draft[]>(INITIAL_DRAFTS);
  const [studioFor, setStudioFor] = useState<string | null>(null);
  const [scheduled, setScheduled] = useState<ScheduledPost[]>(INITIAL_SCHEDULED);
  const [inbox, setInbox] = useState<InboxItem[]>(INITIAL_INBOX);
  const [notifications, setNotifications] = useState<NotificationItem[]>(INITIAL_NOTIFICATIONS);
  const [rules, setRules] = useState<AutomationRule[]>(INITIAL_RULES);
  const [credits, setCredits] = useState(CREDITS.start);
  const [pricingOpen, setPricingOpen] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [discoverState, setDiscoverState] = useState<DiscoverState>({ status: 'idle', live: false, sources: [] });
  const discovering = useRef(false);
  const [draftJobs, setDraftJobs] = useState<Record<string, DraftJob>>({});
  const [locked, setLocked] = useState(false);

  /** Returns an error message, or null when unlocked. */
  const unlock = async (code: string): Promise<string | null> => {
    try {
      const res = await fetch('/api/unlock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) return data.error ?? 'Couldn’t unlock. Try again.';
      setLocked(false);
      void runDiscover();
      return null;
    } catch {
      return 'Couldn’t reach the server.';
    }
  };
  const personality = PERSONALITIES.find((p) => p.key === profile.personality);

  const requestDrafts = async (id: string) => {
    const o = opportunities.find((x) => x.id === id);
    if (!o || draftJobs[id]?.status === 'loading') return null;
    setDraftJobs((j) => ({ ...j, [id]: { status: 'loading' } }));
    try {
      const res = await fetch('/api/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          opportunity: { platform: o.platform, text: o.text, author: o.author, community: o.community, intent: o.intent, topic: o.topic },
          profile: {
            brand: profile.brand,
            product: profile.product,
            audience: profile.audience,
            voice: profile.voice,
            personality: personality ? `${personality.name}: ${personality.description}` : '',
          },
        }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<DraftResponse> & { error?: string; code?: string };
      if (data.code === 'locked') setLocked(true);
      if (!res.ok || !data.drafts) {
        setDraftJobs((j) => ({ ...j, [id]: { status: 'error', error: data.error ?? `Drafting failed (${res.status})`, notConfigured: data.code === 'not_configured' } }));
        return null;
      }
      setOpportunities((os) => os.map((x) => (x.id === id ? { ...x, drafts: data.drafts!, draftAdvice: data.advice } : x)));
      setDraftJobs(({ [id]: _done, ...rest }) => rest);
      return data.drafts;
    } catch {
      setDraftJobs((j) => ({ ...j, [id]: { status: 'error', error: 'Couldn’t reach the server.' } }));
      return null;
    }
  };

  const toast = (text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3600);
  };

  const notify = (title: string, message: string) =>
    setNotifications((n) => [{ id: `n${Date.now()}`, title, message, age: nowLabel(), read: false }, ...n]);

  const setCurrentView = (tab: ViewTab) => {
    setView(tab);
    window.scrollTo({ top: 0 });
  };

  const enterApp = (destination: AppEntry) => {
    setOnboardingComplete(destination !== 'signup');
    setView(destination === 'arena' ? 'battle' : 'dashboard');
    window.scrollTo({ top: 0 });
  };

  const finishOnboarding = (patch: Partial<BrandProfile>, kws: string[]) => {
    setProfile((p) => ({ ...p, ...patch }));
    if (kws.length) setKeywords(kws);
    setOnboardingComplete(true);
    setCurrentView('dashboard');
  };

  const anyConnected = accounts.some((a) => a.connected);
  const platformName = (p: PlatformType) => (p === 'x' ? 'X' : 'Reddit');

  const upsertDraft = (opportunityId: string, tone: ReplyTone, text: string, status: Draft['status']) => {
    setDrafts((ds) => {
      const rest = ds.filter((d) => d.opportunityId !== opportunityId);
      return [{ id: `d_${opportunityId}`, opportunityId, tone, text, status, updatedAt: nowLabel() }, ...rest];
    });
  };

  /** Search the live sources for the current keywords and replace the feed. */
  const runDiscover = async () => {
    if (discovering.current) return;
    if (!keywords.length) {
      setDiscoverState((s) => ({ ...s, status: 'error', error: 'Add at least one keyword in Settings to search.' }));
      return;
    }
    discovering.current = true;
    setDiscoverState((s) => ({ ...s, status: 'loading', error: undefined }));
    try {
      const res = await fetch('/api/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keywords, profile: { product: profile.product, audience: profile.audience } }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<DiscoverResponse> & { error?: string; code?: string };
      if (data.code === 'locked') setLocked(true);
      if (!res.ok || !data.opportunities) throw new Error(data.error ?? `Search failed (${res.status})`);
      const fresh = data.opportunities;
      setOpportunities((prev) => {
        // Sample data goes once live results arrive. Keep what you've already acted on:
        // statuses carry over, and anything drafted or approved stays even if it fell out of the search.
        const kept = discoverState.live ? prev : prev.filter((o) => o.status === 'drafted' || o.status === 'approved');
        const byId = new Map(kept.map((o) => [o.id, o]));
        const merged = fresh.map((o) => (byId.has(o.id) ? { ...o, status: byId.get(o.id)!.status } : o));
        const freshIds = new Set(fresh.map((o) => o.id));
        const carried = kept.filter((o) => !freshIds.has(o.id) && o.status !== 'new' && o.status !== 'dismissed');
        return [...merged, ...carried];
      });
      setDiscoverState({ status: 'done', live: true, sources: data.sources ?? [], ranAt: data.ranAt });
    } catch (e) {
      setDiscoverState((s) => ({ ...s, status: 'error', error: (e as Error).message || 'Search failed' }));
    } finally {
      discovering.current = false;
    }
  };

  // Search once on entering the app (after onboarding, so the keywords are set).
  const inApp = currentView !== 'landing';
  const autoRan = useRef(false);
  useEffect(() => {
    if (inApp && onboardingComplete && !autoRan.current) {
      autoRan.current = true;
      void runDiscover();
    }
  }, [inApp, onboardingComplete]); // eslint-disable-line react-hooks/exhaustive-deps

  const value: AppContextType = {
    currentView,
    setCurrentView,
    onboardingComplete,
    enterApp,
    finishOnboarding,

    profile,
    updateProfile: (patch) => setProfile((p) => ({ ...p, ...patch })),
    keywords,
    addKeyword: (k) => {
      const v = k.trim();
      if (v && !keywords.includes(v)) setKeywords((ks) => [...ks, v]);
    },
    removeKeyword: (k) => setKeywords((ks) => ks.filter((x) => x !== k)),

    accounts,
    anyConnected,
    connectAccount: (p) => {
      setAccounts((as) => as.map((a) => (a.platform === p ? { ...a, connected: true, handle: p === 'x' ? '@socialsamurai' : 'u/socialsamurai' } : a)));
      toast(`${platformName(p)} connected (simulated)`);
    },
    disconnectAccount: (p) => {
      setAccounts((as) => as.map((a) => (a.platform === p ? { ...a, connected: false, handle: undefined } : a)));
      toast(`${platformName(p)} disconnected`);
    },

    opportunities,
    setOpportunityStatus: (id, status) => setOpportunities((os) => os.map((o) => (o.id === id ? { ...o, status } : o))),
    refreshOpportunities: () => {
      setOpportunities((os) => os.map((o) => (o.status === 'dismissed' ? { ...o, status: 'new' } : o)));
      toast('Dismissed conversations restored');
    },
    discoverState,
    runDiscover,

    drafts,
    draftJobs,
    requestDrafts,
    locked,
    unlock,
    studioFor,
    openStudio: (id) => setStudioFor(id),
    closeStudio: () => setStudioFor(null),
    saveDraft: (id, tone, text) => {
      upsertDraft(id, tone, text, 'awaiting');
      setOpportunities((os) => os.map((o) => (o.id === id && o.status !== 'approved' ? { ...o, status: 'drafted' } : o)));
      toast('Draft saved');
    },
    approveDraft: (id, tone, text) => {
      upsertDraft(id, tone, text, 'approved');
      setOpportunities((os) => os.map((o) => (o.id === id ? { ...o, status: 'approved' } : o)));
      const msg = anyConnected
        ? 'Approved. In the preview, publishing is simulated — nothing was posted.'
        : 'Approved. Connect X or Reddit to publish once live connections launch.';
      toast('Reply approved');
      notify('Reply approved', msg);
    },
    discardDraft: (id) => {
      setDrafts((ds) => ds.filter((d) => d.opportunityId !== id));
      setOpportunities((os) => os.map((o) => (o.id === id ? { ...o, status: 'new' } : o)));
      toast('Draft discarded');
    },

    scheduled,
    schedulePost: (p) => {
      setScheduled((s) => [...s, { ...p, id: `s${Date.now()}` }].sort((a, b) => a.when.localeCompare(b.when)));
      toast(p.status === 'draft' ? 'Saved to drafts' : 'Post scheduled');
    },
    removePost: (id) => {
      setScheduled((s) => s.filter((x) => x.id !== id));
      toast('Post removed');
    },

    inbox,
    markRead: (id) => setInbox((i) => i.map((x) => (x.id === id ? { ...x, read: true } : x))),

    notifications,
    markAllNotificationsRead: () => setNotifications((n) => n.map((x) => ({ ...x, read: true }))),

    rules,
    toggleRule: (id) => setRules((r) => r.map((x) => (x.id === id ? { ...x, enabled: !x.enabled } : x))),

    credits,
    creditsMax: CREDITS.max,
    earnCredits: (score) => {
      const earned = score > 800 ? 4 : score > 400 ? 3 : score > 150 ? 2 : 1;
      const added = Math.min(earned, CREDITS.max - credits);
      if (added > 0) setCredits((c) => c + added);
      return added;
    },

    pricingOpen,
    setPricingOpen,

    toasts,
    toast,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

// eslint-disable-next-line react-refresh/only-export-components
export const useApp = () => {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within an AppProvider');
  return ctx;
};
