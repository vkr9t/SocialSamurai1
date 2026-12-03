/**
 * The cookie banner: shown until a choice is made, and reopenable from "Cookie settings".
 * Necessary storage is always on; preferences are opt-in. "Necessary only" is as easy as "Accept all".
 */
import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Cookie, X } from 'lucide-react';
import { CONSENT_EVENTS, getConsent, setConsent } from '../lib/consent';

const btn = 'inline-flex h-10 items-center justify-center rounded-full px-4 text-[14px] font-semibold transition-[background-color,box-shadow,color]';
const primary = `${btn} bg-white text-black hover:shadow-[0_0_0_3px_rgb(118_40_255/0.35)]`;
const secondary = `${btn} text-paper ring-1 ring-inset ring-white/20 hover:bg-white/[0.06]`;

export const CookieBanner: React.FC = () => {
  const [banner, setBanner] = useState(() => !getConsent());
  const [settings, setSettings] = useState(false);
  const [prefs, setPrefs] = useState(() => getConsent()?.preferences ?? false);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const open = () => {
      setPrefs(getConsent()?.preferences ?? false);
      setSettings(true);
    };
    window.addEventListener(CONSENT_EVENTS.open, open);
    return () => window.removeEventListener(CONSENT_EVENTS.open, open);
  }, []);

  useEffect(() => {
    if (!settings) return;
    const prev = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLElement>('input, button')?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setSettings(false);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('keydown', esc);
      prev?.focus?.();
    };
  }, [settings]);

  const choose = (preferences: boolean) => {
    setConsent(preferences);
    setPrefs(preferences);
    setBanner(false);
    setSettings(false);
  };

  return (
    <>
      <AnimatePresence>
        {banner && !settings && (
          <motion.section
            role="region"
            aria-label="Cookie preferences"
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ type: 'spring', stiffness: 260, damping: 28 }}
            className="fixed inset-x-3 bottom-3 z-[80] mx-auto max-w-[460px] rounded-[22px] bg-[#0b0b0e]/95 p-5 text-left ring-1 ring-white/12 shadow-[0_30px_90px_-30px_rgb(118_40_255/0.55)] backdrop-blur-xl sm:inset-x-auto sm:bottom-5 sm:left-5 sm:p-6"
          >
            <p className="flex items-center gap-2 text-[15px] font-semibold text-paper">
              <Cookie className="h-4 w-4 text-samurai" aria-hidden="true" /> Cookies, kept to a minimum
            </p>
            <p className="mt-2 text-[13.5px] leading-relaxed text-steel/75">
              We only store what the site needs to work — keeping you signed in and remembering this choice. With your OK we also remember small preferences, like your Arena best
              score. No ads, no analytics, no tracking.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={() => choose(true)} className={primary}>
                Accept all
              </button>
              <button type="button" onClick={() => choose(false)} className={secondary}>
                Necessary only
              </button>
              <button type="button" onClick={() => setSettings(true)} className={`${btn} text-steel/75 hover:text-paper`}>
                Customize
              </button>
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {settings && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[95] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
            onClick={(e) => e.target === e.currentTarget && setSettings(false)}
          >
            <motion.div
              ref={dialog}
              role="dialog"
              aria-modal="true"
              aria-labelledby="cookie-title"
              initial={{ opacity: 0, y: 14, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8 }}
              className="relative w-full max-w-[480px] rounded-[26px] bg-[#0b0b0e] p-6 ring-1 ring-white/10 sm:p-8"
            >
              <button
                type="button"
                onClick={() => setSettings(false)}
                aria-label="Close"
                className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full text-steel/60 hover:bg-white/5 hover:text-paper"
              >
                <X className="h-4 w-4" />
              </button>
              <h2 id="cookie-title" className="text-[20px] font-semibold text-paper">
                Cookie settings
              </h2>
              <p className="mt-2 text-[13.5px] leading-relaxed text-steel/70">Choose what SocialSamurai may store in your browser. You can change this any time from “Cookie settings”.</p>

              <ul className="mt-6 space-y-3">
                <li className="rounded-2xl bg-white/[0.04] p-4 ring-1 ring-white/[0.07]">
                  <div className="flex items-center justify-between gap-4">
                    <p className="text-[14.5px] font-medium text-paper">Necessary</p>
                    <span className="text-[12.5px] text-steel/55">Always on</span>
                  </div>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-steel/65">Keeps you signed in, remembers the access code when one is required, and stores this choice.</p>
                </li>
                <li className="rounded-2xl bg-white/[0.04] p-4 ring-1 ring-white/[0.07]">
                  <label className="flex cursor-pointer items-center justify-between gap-4">
                    <span className="text-[14.5px] font-medium text-paper">Preferences</span>
                    <input type="checkbox" role="switch" checked={prefs} onChange={(e) => setPrefs(e.target.checked)} className="peer sr-only" />
                    <span
                      aria-hidden="true"
                      className="relative h-6 w-11 shrink-0 rounded-full bg-white/15 transition-colors peer-checked:bg-samurai peer-focus-visible:ring-2 peer-focus-visible:ring-samurai/70 after:absolute after:left-1 after:top-1 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-5"
                    />
                  </label>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-steel/65">Remembers small things on this device, like your Arena best score. Turning it off deletes them.</p>
                </li>
                <li className="rounded-2xl p-4 ring-1 ring-white/[0.07]">
                  <div className="flex items-center justify-between gap-4">
                    <p className="text-[14.5px] font-medium text-steel/70">Analytics and advertising</p>
                    <span className="text-[12.5px] text-steel/55">Not used</span>
                  </div>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-steel/55">SocialSamurai doesn’t use any.</p>
                </li>
              </ul>

              <div className="mt-6 flex flex-wrap justify-end gap-2">
                <button type="button" onClick={() => choose(false)} className={secondary}>
                  Necessary only
                </button>
                <button type="button" onClick={() => choose(prefs)} className={primary}>
                  Save choices
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
