/**
 * Cookie and storage consent.
 *
 * What SocialSamurai stores in the browser:
 * - Necessary (always on): the sign-in session (Supabase, local storage), the access-code cookie when
 *   the server requires one, and this consent choice itself.
 * - Preferences (opt-in): small things remembered for you, like your Arena best score.
 * There are no analytics or advertising cookies, and no third-party trackers.
 */

const KEY = 'ss-consent';
const VERSION = 1;
const OPEN_EVENT = 'ss-open-cookie-settings';
const CHANGE_EVENT = 'ss-consent-change';

export interface Consent {
  v: number;
  preferences: boolean;
  at: string;
}

/** Keys written only with preferences consent; removed when it is withdrawn. */
const PREFERENCE_KEYS = ['ss-arena-best'];

export function getConsent(): Consent | null {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Consent | null;
    return c && c.v === VERSION ? c : null;
  } catch {
    return null;
  }
}

export function setConsent(preferences: boolean) {
  const c: Consent = { v: VERSION, preferences, at: new Date().toISOString() };
  try {
    localStorage.setItem(KEY, JSON.stringify(c));
    if (!preferences) for (const k of PREFERENCE_KEYS) localStorage.removeItem(k);
  } catch {
    /* storage unavailable (private mode): the banner will simply ask again */
  }
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: c }));
}

/** Whether preference storage (e.g. the Arena best score) is allowed. */
export const preferencesAllowed = () => !!getConsent()?.preferences;

/** Opens the cookie settings from anywhere (e.g. a footer link). */
export const openCookieSettings = () => window.dispatchEvent(new Event(OPEN_EVENT));

export const CONSENT_EVENTS = { open: OPEN_EVENT, change: CHANGE_EVENT };
