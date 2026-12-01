import React from 'react';
import { MotionConfig } from 'framer-motion';
import { Header } from './Header';
import { Hero } from './Hero';
import { Manifesto, Radar } from './Discover';
import { CommandCenter, Strategy } from './Story';
import { Approval, Arena, Faq, FinalCall, Footer, Personalities, Pricing, SpecSheet } from './Command';

/**
 * Public marketing site, rendered on the app's 'landing' view.
 * CTAs hand off to the app via `enterApp` in AppContext.
 */
export const MarketingSite: React.FC = () => (
  <MotionConfig reducedMotion="user">
    <div className="si min-h-screen">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-md focus:bg-white focus:px-4 focus:py-2 focus:text-black"
      >
        Skip to content
      </a>
      <Header />
      <main id="main">
        {/* 1 The Ronin */}
        <Hero />
        {/* 2 The mission */}
        <Manifesto />
        {/* 3 The hunt */}
        <Radar />
        {/* 4 The strategy */}
        <Strategy />
        {/* 5 The response */}
        <Approval />
        {/* 6 The command center (with the five-step loop) */}
        <CommandCenter />
        {/* 7 Choose your Samurai */}
        <Personalities />
        <SpecSheet />
        <Arena />
        {/* 8 Pricing */}
        <Pricing />
        <Faq />
        {/* 9 Back to the Ronin */}
        <FinalCall />
      </main>
      <Footer />
    </div>
  </MotionConfig>
);
