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
import { accessToken, accountsEnabled, hasAuthHint, loadSupabase } from '../lib/supabase';
import * as db from '../lib/db';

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
  /** Signed-in users: AI drafts left today, once the server has said (null until then). */
  draftsLeft: number | null;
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


/** How often Keep watch searches again */
const WATCH_MS = 30 * 60_000;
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

  const toast = (text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3600);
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
  const api = async (path: string, body: unknown) => {
    const token = await accessToken();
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
  useEffect(() => {
    if (user) void loadConnections();
    else {
      setAccounts(INITIAL_ACCOUNTS);
      setConnectionsInfo(null);
    }
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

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
    toast(r.ok ? `${name} connected` : `Couldn’t connect ${name}: ${r.reason ?? 'unknown error'}`);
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
        const res = await api(`/api/connect/${p}/start`, {});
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
      const msg = anyConnected
        ? 'Approved. In the preview, publishing is simulated — nothing was posted.'
        : 'Approved. Connect X or Reddit to publish once live connections launch.';
      toast('Reply approved');
      notify('Reply approved', msg);
    },
    discardDraft: (id) => {
      setDrafts((ds) => ds.filter((d) => d.opportunityId !== id));
      persist((uid) => db.deleteDraft(uid, id));
      setStatus(id, 'new');
      toast('Draft discarded');
    },

    scheduled,
    schedulePost: (p) => {
      const local = `s${Date.now()}`;
      setScheduled((s) => [...s, { ...p, id: local }].sort((a, b) => a.when.localeCompare(b.when)));
      persist(async (uid) => {
        const id = await db.addScheduled(uid, p);
        setScheduled((s) => s.map((x) => (x.id === local ? { ...x, id } : x)));
      });
      toast(p.status === 'draft' ? 'Saved to drafts' : 'Post scheduled');
    },
    removePost: (id) => {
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
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

// eslint-disable-next-line react-refresh/only-export-components
export const useApp = () => {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within an AppProvider');
  return ctx;
};
