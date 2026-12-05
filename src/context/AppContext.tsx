import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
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
  ConnectPlatform,
  ConnectionsResponse,
  Publication,
  PublicationsResponse,
  PublishResponse,
  ReplyTone,
  ScheduledPost,
  ScheduledRunResponse,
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
import { accessToken, accountsEnabled, freshAccessToken, hasAuthHint, loadSupabase } from '../lib/supabase';
import * as db from '../lib/db';
import { PLATFORM_NAME, publishKey, publishPlan, xIntentUrl, type PublishPlan } from '../lib/publishing';

export type AppEntry = 'signup' | 'login' | 'demo' | 'arena';

export type Toast = { id: number; text: string; action?: { label: string; run: () => void } };

/** A reply on its way out: counting down (undo still possible), posting, or failed. */
export interface PostJob {
  status: 'countdown' | 'posting' | 'error';
  /** When the countdown ends (ms since 1970) */
  until?: number;
  error?: string;
  /** What went wrong, for the right next step: reconnect, x_reply_restricted, already_replied, uncertain… */
  code?: string;
  /** The earlier reply, when you'd already replied to this conversation */
  url?: string;
}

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

/** Which sign-in screen is open, if any. */
export type AuthScreen = 'signin' | 'signup' | 'reset' | 'new-password' | null;

export interface AccountUser {
  id: string;
  email: string;
}

interface AppContextType {
  currentView: ViewTab;
  setCurrentView: (tab: ViewTab) => void;
  onboardingComplete: boolean;
  enterApp: (destination: AppEntry) => void;
  finishOnboarding: (patch: Partial<BrandProfile>, keywords: string[]) => void;

  /** Accounts (Supabase). `user` is null in demo mode or when signed out. */
  accountsEnabled: boolean;
  user: AccountUser | null;
  /** True while a signed-in user's data is loading */
  loadingAccount: boolean;
  authScreen: AuthScreen;
  setAuthScreen: (s: AuthScreen) => void;
  signOut: () => Promise<void>;

  profile: BrandProfile;
  updateProfile: (patch: Partial<BrandProfile>) => void;
  keywords: string[];
  addKeyword: (k: string) => void;
  removeKeyword: (k: string) => void;

  accounts: SocialAccount[];
  /** Real connections (signed in, accounts on) vs. the preview's simulated ones */
  realConnections: boolean;
  /** Whether the server can store tokens, and how to fix it when it can't */
  connectionsInfo: { ready: boolean; setup?: string } | null;
  connectAccount: (p: ConnectPlatform) => void;
  connectBluesky: (handle: string, appPassword: string) => Promise<string | null>;
  disconnectAccount: (p: ConnectPlatform) => void;
  /** Proves a connection still works (and refreshes its name and picture) */
  checkAccount: (p: ConnectPlatform) => Promise<void>;
  anyConnected: boolean;

  /** Replies that left SocialSamurai, newest first */
  publications: Publication[];
  /** Whether the server keeps the history (null in the preview) */
  publicationsInfo: { ready: boolean; setup?: string } | null;
  postJobs: Record<string, PostJob>;
  /** Approve and send: posts through the connected account after a short undo window, or hands off */
  publishReply: (opportunityId: string, tone: ReplyTone, text: string, opts?: { force?: boolean }) => void;
  /** Hand a reply to the platform yourself (X compose with the reply ready, or copy + open the thread) */
  handOffReply: (opportunityId: string, text: string) => void;
  cancelPost: (opportunityId: string) => void;
  clearPostError: (opportunityId: string) => void;
  removePublication: (id: string) => Promise<void>;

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
  /** Signed-in users: AI drafts left today, once the server has said (null until then). */
  draftsLeft: number | null;
  studioFor: string | null;
  openStudio: (opportunityId: string) => void;
  closeStudio: () => void;
  saveDraft: (opportunityId: string, tone: ReplyTone, text: string) => void;
  approveDraft: (opportunityId: string, tone: ReplyTone, text: string) => void;
  discardDraft: (opportunityId: string) => void;

  scheduled: ScheduledPost[];
  /** Whether scheduled posts really go out, and how (null in the preview) */
  scheduleInfo: { autonomous: boolean; setup?: string } | null;
  schedulePost: (p: Omit<ScheduledPost, 'id'>) => void;
  /** Send a scheduled, failed or draft post right away */
  postNow: (id: string) => void;
  /** Move a post that hasn't gone out to a new time */
  reschedulePost: (id: string, when: string) => void;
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
  /** Shows a toast; returns its id */
  toast: (text: string, opts?: { action?: Toast['action']; ms?: number }) => number;
  dismissToast: (id: number) => void;
}


/** How often Keep watch searches again */
const WATCH_MS = 30 * 60_000;
/** How long you have to undo a post */
export const POST_DELAY_MS = 5000;
const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
const AppContext = createContext<AppContextType | undefined>(undefined);

const nowLabel = () => new Date().toLocaleString(undefined, { hour: 'numeric', minute: '2-digit' });

/** An empty, fresh account (no sample data). */
const BLANK_PROFILE: BrandProfile = { name: '', brand: '', product: '', audience: '', voice: 'Helpful, direct, no hype', personality: 'hunter' };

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
  /** When the last search finished (for Keep watch) */
  const lastRun = useRef(Date.now());
  const [draftJobs, setDraftJobs] = useState<Record<string, DraftJob>>({});
  const [draftsLeft, setDraftsLeft] = useState<number | null>(null);
  const [locked, setLocked] = useState(false);

  // ---------------------------------------------------------------- accounts
  const [user, setUser] = useState<AccountUser | null>(null);
  const [loadingAccount, setLoadingAccount] = useState(false);
  const [authScreen, setAuthScreen] = useState<AuthScreen>(null);
  /** Where to go once the user is signed in (set when they pressed Log in / Start your journey) */
  const pendingEntry = useRef<AppEntry | null>(null);
  const userRef = useRef<AccountUser | null>(null);
  userRef.current = user;

  const dismissToast = (id: number) => setToasts((t) => t.filter((x) => x.id !== id));
  const toast = (text: string, opts: { action?: Toast['action']; ms?: number } = {}) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, text, action: opts.action }]);
    window.setTimeout(() => dismissToast(id), opts.ms ?? (opts.action ? 7000 : 3600));
    return id;
  };

  /** Run a save for the signed-in user in the background; tell them if it fails. Demo mode: no-op. */
  const persist = (save: (userId: string) => Promise<unknown>) => {
    const u = userRef.current;
    if (!u) return;
    save(u.id).catch((e: Error) => {
      console.warn('[save]', e);
      toast('Couldn’t save that change. Check your connection and try again.');
    });
  };

  /** Back to the sample preview (signed out / demo). */
  const resetToSample = () => {
    setProfile(INITIAL_PROFILE);
    setKeywords(INITIAL_KEYWORDS);
    setOpportunities(INITIAL_OPPORTUNITIES);
    setDrafts(INITIAL_DRAFTS);
    setScheduled(INITIAL_SCHEDULED);
    setNotifications(INITIAL_NOTIFICATIONS);
    setRules(INITIAL_RULES);
    setDiscoverState({ status: 'idle', live: false, sources: [] });
    autoRan.current = false;
  };

  /** Load a signed-in user's saved workspace and open the app. */
  const openAccount = async (u: AccountUser) => {
    setLoadingAccount(true);
    try {
      const data = await db.loadUserData(u.id);
      const { onboarded, settings, ...p } = data.profile;
      setProfile({ ...BLANK_PROFILE, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== '')) } as BrandProfile);
      setKeywords(data.keywords);
      setOpportunities(data.opportunities);
      setDrafts(data.drafts);
      setScheduled(data.scheduled);
      setNotifications(data.notifications);
      setRules(INITIAL_RULES.map((r) => ({ ...r, enabled: settings.rules?.[r.id] ?? r.enabled })));
      setDiscoverState({ status: 'idle', live: data.opportunities.length > 0, sources: [] });
      autoRan.current = false;
      setOnboardingComplete(onboarded);
      const entry = pendingEntry.current;
      pendingEntry.current = null;
      if (entry || currentViewRef.current !== 'landing') {
        setView(onboarded ? (entry === 'arena' ? 'battle' : 'dashboard') : 'dashboard');
        window.scrollTo({ top: 0 });
      }
    } catch (e) {
      console.warn('[account]', e);
      toast('Couldn’t load your workspace. Please try again.');
    } finally {
      setLoadingAccount(false);
    }
  };

  const currentViewRef = useRef(currentView);
  currentViewRef.current = currentView;

  // Accounts load on demand: now if this browser may be signed in (or came from an email link),
  // otherwise the first time sign-in opens. Anonymous visitors never download the client.
  const listening = useRef(false);
  const wantAccounts = accountsEnabled && (authScreen !== null || hasAuthHint());
  useEffect(() => {
    if (!wantAccounts || listening.current) return;
    listening.current = true;
    let unsubscribe = () => {};
    let cancelled = false;
    const toUser = (s: Session | null): AccountUser | null => (s?.user ? { id: s.user.id, email: s.user.email ?? '' } : null);
    void loadSupabase().then((supabase) => {
      if (!supabase || cancelled) return;
      const { data } = supabase.auth.onAuthStateChange((event, session) => {
      const next = toUser(session);
      if (event === 'PASSWORD_RECOVERY') setAuthScreen('new-password');
      if (event === 'SIGNED_OUT') {
        setUser(null);
        setDraftsLeft(null);
        stopPosting();
        resetToSample();
        return;
      }
      // Load the workspace once per signed-in user (token refreshes don't reload)
      if (next && next.id !== userRef.current?.id) {
        setUser(next);
        if (event !== 'PASSWORD_RECOVERY') setAuthScreen(null);
        // Defer: Supabase recommends not awaiting other Supabase calls inside this callback
        window.setTimeout(() => void openAccount(next), 0);
      }
      });
      unsubscribe = () => data.subscription.unsubscribe();
    });
    return () => {
      cancelled = true;
      listening.current = false;
      unsubscribe();
    };
  }, [wantAccounts]); // eslint-disable-line react-hooks/exhaustive-deps

  const signOut = async () => {
    await (await loadSupabase())?.auth.signOut();
    setView('landing');
    window.scrollTo({ top: 0 });
    toast('Signed out');
  };

  /** Our own API: send the signed-in user's token so the server knows who's asking. */
  const api = async (path: string, body: unknown, freshFor?: number) => {
    const token = freshFor ? await freshAccessToken(freshFor) : await accessToken();
    return fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  };

  const apiGet = async (path: string) => {
    const token = await accessToken();
    return fetch(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  };

  /* ------------------------------------------------------- connected accounts */
  const [connectionsInfo, setConnectionsInfo] = useState<{ ready: boolean; setup?: string } | null>(null);
  const realConnections = accountsEnabled && !!user;
  const loadConnections = async () => {
    try {
      const res = await apiGet('/api/connections');
      const data = (await res.json().catch(() => ({}))) as Partial<ConnectionsResponse> & { error?: string };
      if (!res.ok || !data.accounts) throw new Error(data.error ?? `Couldn’t load connections (${res.status})`);
      setAccounts(data.accounts);
      setConnectionsInfo({ ready: !!data.ready, setup: data.setup });
    } catch (e) {
      setConnectionsInfo({ ready: false, setup: (e as Error).message });
    }
  };
  /* ------------------------------------------------------------ publishing */
  const [publications, setPublications] = useState<Publication[]>([]);
  const [publicationsInfo, setPublicationsInfo] = useState<{ ready: boolean; setup?: string } | null>(null);
  const [postJobs, setPostJobs] = useState<Record<string, PostJob>>({});
  const postTimers = useRef(new Map<string, number>());
  /** The "Posting… Undo" toast of each countdown, so undoing from Reply Studio clears it too */
  const postToasts = useRef(new Map<string, number>());
  const loadPublications = async () => {
    try {
      const res = await apiGet('/api/publications');
      const data = (await res.json().catch(() => ({}))) as Partial<PublicationsResponse> & { error?: string };
      if (!res.ok || !data.publications) throw new Error(data.error ?? `Couldn’t load your posts (${res.status})`);
      setPublications(data.publications);
      setPublicationsInfo({ ready: !!data.ready, setup: data.setup });
    } catch (e) {
      setPublicationsInfo({ ready: false, setup: (e as Error).message });
    }
  };
  /** Stop anything counting down (signing out, say): nothing goes out unattended */
  const stopPosting = () => {
    postTimers.current.forEach((t) => window.clearTimeout(t));
    postTimers.current.clear();
    setPostJobs({});
  };

  useEffect(() => {
    if (user) {
      void loadConnections();
      void loadPublications();
    } else {
      setAccounts(INITIAL_ACCOUNTS);
      setConnectionsInfo(null);
      setPublications([]);
      setPublicationsInfo(null);
    }
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // A post counting down or in flight: leaving the page would lose it, so ask first
  const sending = Object.values(postJobs).some((j) => j.status === 'countdown' || j.status === 'posting');
  useEffect(() => {
    if (!sending) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [sending]);

  /* --------------------------------------------------------- scheduled posts */
  const [scheduleInfo, setScheduleInfo] = useState<{ autonomous: boolean; setup?: string } | null>(null);
  const scheduledRef = useRef(scheduled);
  scheduledRef.current = scheduled;
  const runningSchedule = useRef(false);

  /** Tells you about posts that went out (or didn't) since the last look. */
  const announce = (before: ScheduledPost[], after: ScheduledPost[]) => {
    const was = new Map(before.map((p) => [p.id, p.status]));
    for (const p of after) {
      const prev = was.get(p.id);
      if (!prev || prev === p.status) continue;
      const name = platformName(p.platform);
      if (p.status === 'posted') toast(`Scheduled post published on ${name}${p.simulated ? ' (simulated)' : ''}`, p.url ? { action: { label: 'View', run: () => void window.open(p.url, '_blank', 'noopener') } } : {});
      else if (p.status === 'failed') toast(`A scheduled ${name} post didn’t go out: ${p.error ?? 'unknown error'}`, { ms: 9000, action: { label: 'Calendar', run: () => setView('calendar') } });
    }
  };

  /** Posts anything due (the server does the posting) and syncs the calendar with how it went. */
  const runScheduled = async () => {
    if (runningSchedule.current) return;
    runningSchedule.current = true;
    try {
      const res = await api('/api/scheduled/run', {});
      const data = (await res.json().catch(() => ({}))) as Partial<ScheduledRunResponse> & { error?: string };
      if (!res.ok || !data.posts) throw new Error(data.error ?? `Couldn’t check scheduled posts (${res.status})`);
      setScheduleInfo({ autonomous: !!data.autonomous, setup: data.setup });
      if (data.setup) return; // the database can't track posting yet: keep what's on screen
      const before = scheduledRef.current;
      // Posts saved a moment ago may not have their database id yet: keep them
      const pending = before.filter((p) => p.id.startsWith('local-'));
      setScheduled([...data.posts, ...pending].sort((a, b) => a.when.localeCompare(b.when)));
      announce(before, data.posts);
    } catch (e) {
      console.warn('[schedule]', e);
    } finally {
      runningSchedule.current = false;
    }
  };

  // Check in when the next post is due (and every few minutes, to pick up what the server posted)
  const nextDue = scheduled.filter((p) => p.status === 'scheduled').reduce((m, p) => Math.min(m, Date.parse(p.when)), Infinity);
  const busy = scheduled.some((p) => p.status === 'posting');
  useEffect(() => {
    if (!user) {
      // Preview: "post" due posts locally, clearly marked as simulated
      if (!Number.isFinite(nextDue)) return;
      const t = window.setTimeout(() => {
        const before = scheduledRef.current;
        const now = Date.now();
        const after = before.map((p) => (p.status === 'scheduled' && Date.parse(p.when) <= now ? { ...p, status: 'posted' as const, simulated: true, postedAt: new Date(now).toISOString() } : p));
        setScheduled(after);
        announce(before, after);
      }, Math.min(Math.max(nextDue - Date.now(), 0) + 500, 2 ** 31 - 1));
      return () => window.clearTimeout(t);
    }
    if (!realConnections) return;
    const wait = busy ? 10_000 : Math.min(Math.max(nextDue - Date.now(), 0) + 1000, 5 * 60_000);
    const t = window.setTimeout(() => void runScheduled(), wait);
    return () => window.clearTimeout(t);
  }, [user?.id, realConnections, nextDue, busy, scheduled.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // On sign-in: catch up on anything that came due (or went out) while the app was closed
  useEffect(() => {
    if (user && realConnections) void runScheduled();
    else setScheduleInfo(null);
  }, [user?.id, realConnections]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Puts a post back in the queue at `when` (now, for "post now"). */
  const requeue = (id: string, when: string) => {
    const p = scheduledRef.current.find((x) => x.id === id);
    if (!p || p.status === 'posting' || p.status === 'posted') return;
    setScheduled((s) => s.map((x) => (x.id === id ? { ...x, status: 'scheduled' as const, when, error: undefined } : x)).sort((a, b) => a.when.localeCompare(b.when)));
    const u = userRef.current;
    if (!u) return;
    db.rescheduleScheduled(u.id, id, when)
      .then(() => {
        if (Date.parse(when) <= Date.now() + 1000) void runScheduled();
      })
      .catch((e: Error) => {
        console.warn('[schedule]', e);
        toast('Couldn’t save that change. Check your connection and try again.');
      });
  };

  // Back from a platform's sign-in: /?connect=x&result=ok (or error&reason=…)
  const connectReturn = useRef<{ platform: string; ok: boolean; reason?: string } | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const platform = q.get('connect');
    if (!platform) return;
    connectReturn.current = { platform, ok: q.get('result') === 'ok', reason: q.get('reason') ?? undefined };
    q.delete('connect');
    q.delete('result');
    q.delete('reason');
    const rest = q.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`);
  }, []);
  useEffect(() => {
    const r = connectReturn.current;
    if (!r || !user || loadingAccount) return;
    connectReturn.current = null;
    setView('connections');
    const name = r.platform === 'x' ? 'X' : r.platform === 'reddit' ? 'Reddit' : 'Bluesky';
    toast(r.ok ? `${name} connected` : `Couldn’t connect ${name}: ${r.reason ?? 'unknown error'}`, r.ok ? {} : { ms: 8000 });
  }, [user?.id, loadingAccount]); // eslint-disable-line react-hooks/exhaustive-deps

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
      const res = await api('/api/draft', {
        opportunity: { platform: o.platform, text: o.text, author: o.author, community: o.community, intent: o.intent, topic: o.topic },
        profile: {
          brand: profile.brand,
          product: profile.product,
          audience: profile.audience,
          voice: profile.voice,
          personality: personality ? `${personality.name}: ${personality.description}` : '',
        },
      });
      const data = (await res.json().catch(() => ({}))) as Partial<DraftResponse> & { error?: string; code?: string };
      if (data.code === 'locked') setLocked(true);
      if (data.code === 'signin') setAuthScreen('signin');
      if (data.code === 'daily_limit' && user) setDraftsLeft(0);
      if (typeof data.draftsLeft === 'number') setDraftsLeft(data.draftsLeft);
      if (!res.ok || !data.drafts) {
        setDraftJobs((j) => ({ ...j, [id]: { status: 'error', error: data.error ?? `Drafting failed (${res.status})`, notConfigured: data.code === 'not_configured' } }));
        return null;
      }
      const updated = { ...o, drafts: data.drafts, draftAdvice: data.advice };
      setOpportunities((os) => os.map((x) => (x.id === id ? updated : x)));
      // Keep the AI's suggestions with the conversation, so reopening it doesn't cost another draft
      persist((uid) => db.saveDiscovered(uid, [updated], new Map([[id, o.status]])));
      setDraftJobs(({ [id]: _done, ...rest }) => rest);
      return data.drafts;
    } catch {
      setDraftJobs((j) => ({ ...j, [id]: { status: 'error', error: 'Couldn’t reach the server.' } }));
      return null;
    }
  };

  const notify = (title: string, message: string) => {
    const local = `n${Date.now()}`;
    setNotifications((n) => [{ id: local, title, message, age: nowLabel(), read: false }, ...n]);
    persist(async (uid) => {
      const id = await db.addNotification(uid, title, message);
      setNotifications((n) => n.map((x) => (x.id === local ? { ...x, id } : x)));
    });
  };

  const setCurrentView = (tab: ViewTab) => {
    setView(tab);
    window.scrollTo({ top: 0 });
  };

  const enterApp = (destination: AppEntry) => {
    // With accounts on, Log in / Start your journey go through sign-in first
    if (accountsEnabled && !user && (destination === 'signup' || destination === 'login')) {
      pendingEntry.current = destination;
      setAuthScreen(destination === 'signup' ? 'signup' : 'signin');
      return;
    }
    if (user) {
      setView(destination === 'arena' ? 'battle' : 'dashboard');
    } else {
      setOnboardingComplete(destination !== 'signup');
      setView(destination === 'arena' ? 'battle' : 'dashboard');
    }
    window.scrollTo({ top: 0 });
  };

  const finishOnboarding = (patch: Partial<BrandProfile>, kws: string[]) => {
    setProfile((p) => ({ ...p, ...patch }));
    if (kws.length) setKeywords(kws);
    setOnboardingComplete(true);
    setCurrentView('dashboard');
    persist(async (uid) => {
      await db.saveProfile(uid, { ...patch, onboarded: true });
      if (kws.length) await db.replaceKeywords(uid, kws);
    });
  };

  // Profile edits arrive keystroke by keystroke: save them once typing pauses
  const profileSave = useRef<{ timer: number; patch: Partial<BrandProfile> }>({ timer: 0, patch: {} });
  const updateProfile = (patch: Partial<BrandProfile>) => {
    setProfile((p) => ({ ...p, ...patch }));
    if (!userRef.current) return;
    const s = profileSave.current;
    s.patch = { ...s.patch, ...patch };
    window.clearTimeout(s.timer);
    s.timer = window.setTimeout(() => {
      const pending = s.patch;
      s.patch = {};
      persist((uid) => db.saveProfile(uid, pending));
    }, 700);
  };

  const anyConnected = accounts.some((a) => a.connected);
  const platformName = (p: ConnectPlatform | PlatformType) => (p === 'x' ? 'X' : p === 'reddit' ? 'Reddit' : 'Bluesky');

  const upsertDraft = (opportunityId: string, tone: ReplyTone, text: string, status: Draft['status']) => {
    setDrafts((ds) => {
      const rest = ds.filter((d) => d.opportunityId !== opportunityId);
      return [{ id: `d_${opportunityId}`, opportunityId, tone, text, status, updatedAt: nowLabel() }, ...rest];
    });
    persist((uid) => db.saveDraft(uid, opportunityId, tone, text, status));
  };

  const setStatus = (id: string, status: Opportunity['status']) => {
    setOpportunities((os) => os.map((o) => (o.id === id ? { ...o, status } : o)));
    persist((uid) => db.setOpportunityStatus(uid, id, status));
  };

  const recordPublication = (p: Publication) => setPublications((ps) => [p, ...ps.filter((x) => x.id !== p.id)]);
  const clearJob = (id: string) => setPostJobs(({ [id]: _done, ...rest }) => rest);
  const openTab = (url: string) => window.open(url, '_blank', 'noopener,noreferrer');

  /**
   * Hands a reply to the platform for you to post: X opens its compose page as a reply with your text in
   * it; anywhere else the reply is copied and the thread opens. Runs inside the click, so the new tab
   * isn't blocked.
   */
  const handOff = (o: Opportunity, text: string, plan: PublishPlan) => {
    const name = PLATFORM_NAME[o.platform];
    const intent = o.platform === 'x' ? xIntentUrl(o, text) : null;
    if (intent) openTab(intent);
    else {
      void navigator.clipboard?.writeText(text).catch(() => undefined);
      if (o.url) openTab(o.url);
    }
    const local: Publication = { id: `h_${Date.now()}`, platform: o.platform, opportunityId: o.id, text, status: 'handoff', targetUrl: o.url, at: new Date().toISOString(), simulated: !realConnections };
    recordPublication(local);
    if (realConnections) {
      void api('/api/publish', { platform: o.platform, opportunityId: o.id, target: { id: o.id, url: o.url }, text, key: publishKey(o.id, text, 'handoff'), mode: 'handoff' })
        .then(async (res) => {
          const data = (await res.json().catch(() => ({}))) as Partial<PublishResponse>;
          if (res.ok && data.publication) setPublications((ps) => [data.publication!, ...ps.filter((x) => x.id !== local.id && x.id !== data.publication!.id)]);
        })
        .catch(() => undefined);
    }
    const why = plan.kind === 'x-handoff' && plan.reason === 'no-mention' ? ' (X only takes app replies when the author mentioned you)' : '';
    toast(intent ? `X opened with your reply ready — press Reply there${why}` : o.url ? `Reply copied — paste it on ${name}` : 'Reply copied', { ms: 6000 });
  };

  /** Sends a reply through the connected account (or, in the preview, pretends to). */
  const sendPost = async (o: Opportunity, text: string, account: SocialAccount, force: boolean) => {
    const name = PLATFORM_NAME[o.platform];
    setPostJobs((j) => ({ ...j, [o.id]: { status: 'posting' } }));
    if (!realConnections || account.simulated) {
      await wait(700);
      recordPublication({ id: `sim_${Date.now()}`, platform: o.platform, opportunityId: o.id, text, status: 'posted', via: account.handle, targetUrl: o.url, at: new Date().toISOString(), simulated: true });
      clearJob(o.id);
      toast(`Posted to ${name} — simulated, nothing left the preview`);
      return;
    }
    try {
      const res = await api('/api/publish', { platform: o.platform, opportunityId: o.id, target: { id: o.id, url: o.url }, text, key: publishKey(o.id, text), force });
      const data = (await res.json().catch(() => ({}))) as Partial<PublishResponse> & { error?: string; code?: string; url?: string };
      if (res.ok && data.publication) {
        const p = data.publication;
        recordPublication(p);
        clearJob(o.id);
        toast(`Posted to ${name} as ${p.via ?? account.handle}`, p.url ? { action: { label: 'View', run: () => openTab(p.url!) }, ms: 8000 } : {});
        notify('Reply posted', `${name}${p.via ? ` · ${p.via}` : ''}: “${text.slice(0, 100)}${text.length > 100 ? '…' : ''}”`);
        void loadConnections();
        return;
      }
      if (data.code === 'signin') setAuthScreen('signin');
      if (data.code === 'reconnect') void loadConnections();
      setPostJobs((j) => ({ ...j, [o.id]: { status: 'error', error: data.error ?? `Posting failed (${res.status})`, code: data.code, url: data.url } }));
      // The failed attempt is in the history too, with its reason
      void loadPublications();
    } catch {
      setPostJobs((j) => ({
        ...j,
        [o.id]: { status: 'error', error: `Couldn’t reach SocialSamurai. Check ${name} before trying again — the reply may or may not have gone out.`, code: 'uncertain' },
      }));
    }
  };

  const publishReply = (id: string, tone: ReplyTone, text: string, opts: { force?: boolean } = {}) => {
    const o = opportunities.find((x) => x.id === id);
    const busy = postJobs[id]?.status;
    if (!o || !text.trim() || busy === 'countdown' || busy === 'posting') return;
    // Sending is approving
    upsertDraft(id, tone, text, 'approved');
    if (o.status !== 'approved') setStatus(id, 'approved');
    const plan = publishPlan(o, accounts);
    if (plan.kind !== 'direct') return handOff(o, text, plan);
    // A few seconds to change your mind before it's public
    const until = Date.now() + POST_DELAY_MS;
    setPostJobs((j) => ({ ...j, [id]: { status: 'countdown', until } }));
    const timer = window.setTimeout(() => {
      postTimers.current.delete(id);
      void sendPost(o, text, plan.account, !!opts.force);
    }, POST_DELAY_MS);
    postTimers.current.set(id, timer);
    postToasts.current.set(id, toast(`Posting to ${PLATFORM_NAME[o.platform]} as ${plan.account.handle}…`, { action: { label: 'Undo', run: () => cancelPost(id) }, ms: POST_DELAY_MS }));
  };

  const cancelPost = (id: string) => {
    const t = postTimers.current.get(id);
    if (!t) return;
    window.clearTimeout(t);
    postTimers.current.delete(id);
    const shown = postToasts.current.get(id);
    if (shown) dismissToast(shown);
    postToasts.current.delete(id);
    clearJob(id);
    toast('Not posted — your reply is still approved');
  };

  /** Search the live sources for the current keywords and replace the feed. */
  const runDiscover = async () => {
    if (discovering.current) return;
    if (!keywords.length) {
      setDiscoverState((s) => ({ ...s, status: 'error', error: 'Add at least one keyword in Settings to search.' }));
      return;
    }
    discovering.current = true;
    // What was already known, so only genuinely new finds raise an alert
    const known = new Set(opportunities.map((o) => o.id));
    const alertsOn = !!rules.find((r) => r.id === 'r2')?.enabled && (discoverState.live || !!userRef.current);
    setDiscoverState((s) => ({ ...s, status: 'loading', error: undefined }));
    try {
      const res = await api('/api/discover', { keywords, profile: { product: profile.product, audience: profile.audience } });
      const data = (await res.json().catch(() => ({}))) as Partial<DiscoverResponse> & { error?: string; code?: string };
      if (data.code === 'locked') setLocked(true);
      if (!res.ok || !data.opportunities) throw new Error(data.error ?? `Search failed (${res.status})`);
      const fresh = data.opportunities;
      // Sample data goes once live results arrive. Keep what you've already acted on: statuses
      // and AI drafts carry over, and anything drafted or approved stays even if it fell out of the search.
      const kept = discoverState.live || userRef.current ? opportunities : opportunities.filter((o) => o.status === 'drafted' || o.status === 'approved');
      const byId = new Map(kept.map((o) => [o.id, o]));
      const merged = fresh.map((o) => {
        const prev = byId.get(o.id);
        return prev ? { ...o, status: prev.status, drafts: prev.drafts, draftAdvice: prev.draftAdvice } : o;
      });
      const freshIds = new Set(fresh.map((o) => o.id));
      const carried = kept.filter((o) => !freshIds.has(o.id) && o.status !== 'new' && o.status !== 'dismissed');
      setOpportunities([...merged, ...carried]);
      persist((uid) => db.saveDiscovered(uid, merged, new Map(merged.map((o) => [o.id, o.status]))));
      setDiscoverState({ status: 'done', live: true, sources: data.sources ?? [], ranAt: data.ranAt });
      lastRun.current = Date.now();
      // High-score alerts: a notification for new conversations scoring 85 or more
      const alerts = alertsOn ? fresh.filter((o) => o.score >= 85 && !known.has(o.id)).sort((a, b) => b.score - a.score) : [];
      if (alerts.length) {
        const top = alerts[0];
        const where = top.community ?? top.handle;
        notify(
          alerts.length === 1 ? 'A conversation worth joining' : `${alerts.length} conversations worth joining`,
          `${top.score}/100${where ? ` · ${where}` : ''}: “${top.text.slice(0, 100)}${top.text.length > 100 ? '…' : ''}”`,
        );
        toast(alerts.length === 1 ? 'New high-scoring conversation' : `${alerts.length} new high-scoring conversations`);
      }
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
    if (inApp && onboardingComplete && !loadingAccount && !autoRan.current) {
      autoRan.current = true;
      void runDiscover();
    }
  }, [inApp, onboardingComplete, loadingAccount]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep watch (rule r1): search again on a timer while the app is open, and when you come back to
  // the tab after a while. The server caches results for a few minutes, so this stays light.
  const runLatest = useRef(runDiscover);
  useEffect(() => {
    runLatest.current = runDiscover;
  });
  const watching = !!rules.find((r) => r.id === 'r1')?.enabled;
  useEffect(() => {
    if (!inApp || !onboardingComplete || loadingAccount || !watching) return;
    const due = () => document.visibilityState === 'visible' && Date.now() - lastRun.current >= WATCH_MS;
    const tick = window.setInterval(() => due() && void runLatest.current(), 60_000);
    const back = () => due() && void runLatest.current();
    document.addEventListener('visibilitychange', back);
    return () => {
      window.clearInterval(tick);
      document.removeEventListener('visibilitychange', back);
    };
  }, [inApp, onboardingComplete, loadingAccount, watching]);

  const value: AppContextType = {
    currentView,
    setCurrentView,
    onboardingComplete,
    enterApp,
    finishOnboarding,

    accountsEnabled,
    user,
    loadingAccount,
    authScreen,
    setAuthScreen,
    signOut,

    profile,
    updateProfile,
    keywords,
    addKeyword: (k) => {
      const v = k.trim();
      if (!v || keywords.includes(v)) return;
      setKeywords((ks) => [...ks, v]);
      persist((uid) => db.addKeyword(uid, v));
    },
    removeKeyword: (k) => {
      setKeywords((ks) => ks.filter((x) => x !== k));
      persist((uid) => db.removeKeyword(uid, k));
    },

    accounts,
    anyConnected,
    realConnections,
    connectionsInfo,
    connectAccount: (p) => {
      // Preview without accounts: simulate it
      if (!accountsEnabled) {
        setAccounts((as) => as.map((a) => (a.platform === p ? { ...a, connected: true, simulated: true, handle: p === 'x' ? '@socialsamurai' : p === 'reddit' ? 'u/socialsamurai' : '@socialsamurai.bsky.social' } : a)));
        toast(`${platformName(p)} connected (simulated)`);
        return;
      }
      if (!user) {
        setAuthScreen('signin');
        toast('Sign in to connect your accounts');
        return;
      }
      void (async () => {
        // The platform's callback uses this token up to ten minutes from now: make sure it lasts
        const res = await api(`/api/connect/${p}/start`, {}, 15 * 60);
        const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
        // Off to the platform's own sign-in; it sends the browser back here
        if (res.ok && data.url) window.location.assign(data.url);
        else toast(data.error ?? `Couldn’t start connecting ${platformName(p)}`);
      })();
    },
    connectBluesky: async (handle, appPassword) => {
      const res = await api('/api/connect/bluesky', { handle, appPassword });
      const data = (await res.json().catch(() => ({}))) as { handle?: string; error?: string };
      if (!res.ok) return data.error ?? 'Couldn’t connect Bluesky';
      await loadConnections();
      toast(`Bluesky connected as ${data.handle}`);
      return null;
    },
    checkAccount: async (p) => {
      const acc = accounts.find((a) => a.platform === p);
      if (!realConnections || acc?.simulated) {
        toast(`${platformName(p)} looks good (simulated)`);
        return;
      }
      try {
        const res = await api(`/api/connect/${p}/check`, {});
        const data = (await res.json().catch(() => ({}))) as { account?: SocialAccount; error?: string };
        if (!res.ok || !data.account) throw new Error(data.error ?? `Couldn’t check ${platformName(p)}`);
        const a = data.account;
        setAccounts((as) => as.map((x) => (x.platform === p ? a : x)));
        toast(a.health === 'reconnect' ? `${platformName(p)} needs reconnecting` : `${platformName(p)} is connected and working`);
      } catch (e) {
        toast((e as Error).message);
      }
    },
    disconnectAccount: (p) => {
      const acc = accounts.find((a) => a.platform === p);
      if (!realConnections || acc?.simulated) {
        setAccounts((as) => as.map((a) => (a.platform === p ? { ...a, connected: false, simulated: false, handle: undefined } : a)));
        toast(`${platformName(p)} disconnected`);
        return;
      }
      void (async () => {
        const res = await api(`/api/connect/${p}/disconnect`, {});
        if (res.ok) {
          await loadConnections();
          toast(`${platformName(p)} disconnected`);
        } else toast(`Couldn’t disconnect ${platformName(p)}`);
      })();
    },

    publications,
    publicationsInfo,
    postJobs,
    publishReply,
    handOffReply: (id, text) => {
      const o = opportunities.find((x) => x.id === id);
      if (!o) return;
      clearJob(id);
      const plan = publishPlan(o, accounts);
      handOff(o, text, plan.kind === 'direct' ? { kind: 'handoff', account: plan.account, reason: 'no-api' } : plan);
    },
    cancelPost,
    clearPostError: clearJob,
    removePublication: async (pid) => {
      const p = publications.find((x) => x.id === pid);
      if (!p) return;
      const name = PLATFORM_NAME[p.platform];
      if (p.simulated || !realConnections) {
        setPublications((ps) => ps.map((x) => (x.id === pid ? { ...x, status: 'removed' } : x)));
        toast(`Removed from ${name} (simulated)`);
        return;
      }
      try {
        const res = await api('/api/publications/remove', { id: pid });
        const data = (await res.json().catch(() => ({}))) as Partial<PublishResponse> & { error?: string };
        if (!res.ok || !data.publication) throw new Error(data.error ?? `Couldn’t remove it from ${name}`);
        recordPublication(data.publication);
        toast(`Removed from ${name}`);
      } catch (e) {
        toast((e as Error).message);
      }
    },

    opportunities,
    setOpportunityStatus: setStatus,
    refreshOpportunities: () => {
      setOpportunities((os) => os.map((o) => (o.status === 'dismissed' ? { ...o, status: 'new' } : o)));
      persist((uid) => db.restoreDismissed(uid));
      toast('Dismissed conversations restored');
    },
    discoverState,
    runDiscover,

    drafts,
    draftJobs,
    requestDrafts,
    draftsLeft,
    locked,
    unlock,
    studioFor,
    openStudio: (id) => setStudioFor(id),
    closeStudio: () => setStudioFor(null),
    saveDraft: (id, tone, text) => {
      upsertDraft(id, tone, text, 'awaiting');
      const o = opportunities.find((x) => x.id === id);
      if (o && o.status !== 'approved') setStatus(id, 'drafted');
      toast('Draft saved');
    },
    approveDraft: (id, tone, text) => {
      upsertDraft(id, tone, text, 'approved');
      setStatus(id, 'approved');
      toast('Reply approved');
    },
    discardDraft: (id) => {
      setDrafts((ds) => ds.filter((d) => d.opportunityId !== id));
      persist((uid) => db.deleteDraft(uid, id));
      setStatus(id, 'new');
      toast('Draft discarded');
    },

    scheduled,
    scheduleInfo,
    schedulePost: (p) => {
      const local = `local-${Date.now()}`;
      setScheduled((s) => [...s, { ...p, id: local }].sort((a, b) => a.when.localeCompare(b.when)));
      persist(async (uid) => {
        const id = await db.addScheduled(uid, p);
        setScheduled((s) => s.map((x) => (x.id === local ? { ...x, id } : x)));
        if (p.status === 'scheduled' && Date.parse(p.when) <= Date.now() + 1000) void runScheduled();
      });
      const name = platformName(p.platform);
      toast(p.status === 'draft' ? 'Saved to drafts' : `Scheduled for ${name}, ${new Date(p.when).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}${user ? '' : ' (simulated)'}`);
    },
    postNow: (id) => requeue(id, new Date().toISOString()),
    reschedulePost: (id, when) => {
      requeue(id, when);
      toast(`Moved to ${new Date(when).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`);
    },
    removePost: (id) => {
      if (scheduled.find((x) => x.id === id)?.status === 'posting') {
        toast('That post is being published right now');
        return;
      }
      setScheduled((s) => s.filter((x) => x.id !== id));
      persist((uid) => db.removeScheduled(uid, id));
      toast('Post removed');
    },

    inbox,
    markRead: (id) => setInbox((i) => i.map((x) => (x.id === id ? { ...x, read: true } : x))),

    notifications,
    markAllNotificationsRead: () => {
      setNotifications((n) => n.map((x) => ({ ...x, read: true })));
      persist((uid) => db.markNotificationsRead(uid));
    },

    rules,
    toggleRule: (id) => {
      const next = rules.map((x) => (x.id === id ? { ...x, enabled: !x.enabled } : x));
      setRules(next);
      persist((uid) => db.saveProfile(uid, { settings: { rules: Object.fromEntries(next.map((r) => [r.id, r.enabled])) } }));
    },

    credits,
    creditsMax: CREDITS.max,
    earnCredits: (score) => {
      // Arena scores: a strong round clears 10,000; one knockout is about 2,500
      const earned = score > 12000 ? 4 : score > 6000 ? 3 : score > 2000 ? 2 : 1;
      const added = Math.min(earned, CREDITS.max - credits);
      if (added > 0) setCredits((c) => c + added);
      return added;
    },

    pricingOpen,
    setPricingOpen,

    toasts,
    toast,
    dismissToast,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

// eslint-disable-next-line react-refresh/only-export-components
export const useApp = () => {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within an AppProvider');
  return ctx;
};
