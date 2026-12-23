'use client';

import { useEffect, useRef, useState } from 'react';
import { getDictionary, type Locale } from '../i18n';

export function shouldPlayHero(reducedMotion: boolean | null, paused: boolean) {
  return reducedMotion === false && !paused;
}

/** Phones never get the video: the same breakpoint the stylesheet uses for the short still image. */
export const HERO_VIDEO_QUERY = '(min-width: 601px)';

/**
 * The video element only exists once the browser has said that the screen is wide enough and that motion is allowed.
 * Until then, and always on phones, the hero is a still frame: nothing else is downloaded.
 */
export function shouldMountHeroVideo(wide: boolean | null, reducedMotion: boolean | null) {
  return wide === true && reducedMotion === false;
}

export default function HeroMedia({ locale = 'es' }: { locale?: Locale }) {
  const t = getDictionary(locale).heroMedia;
  const videoRef = useRef<HTMLVideoElement>(null);
  const [reducedMotion, setReducedMotion] = useState<boolean | null>(null);
  const [paused, setPaused] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [wide, setWide] = useState<boolean | null>(null);
  const showVideo = shouldMountHeroVideo(wide, reducedMotion) && !failed;
  const enabled = showVideo && shouldPlayHero(reducedMotion, paused);

  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(preference.matches);
    update();
    preference.addEventListener('change', update);
    return () => preference.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    const screen = window.matchMedia(HERO_VIDEO_QUERY);
    const update = () => setWide(screen.matches);
    update();
    screen.addEventListener('change', update);
    return () => screen.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!enabled) {
      video.pause();
      return;
    }
    let cancelled = false;
    void video.play().catch(() => {
      if (!cancelled) setPaused(true);
    });
    return () => {
      cancelled = true;
      video.pause();
    };
  }, [enabled]);

  function togglePlayback() {
    const video = videoRef.current;
    if (!video) return;
    if (playing) {
      setPaused(true);
      video.pause();
    } else {
      setPaused(false);
      // Explicit user interaction can retry browser-blocked autoplay.
      void video.play().catch(() => setPaused(true));
    }
  }

  return (
    <figure className="hero-media" aria-label={t.label}>
      <div className="hero-media-stage">
        {/* A real frame of the video. It is the whole hero on phones and with reduced motion, and what stays if the
            browser cannot decode the video. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="hero-media-image" src="/videos/devtecia-hero-poster.jpg" alt={t.fallbackAlt} width={1280} height={720} />
        {showVideo && (
          <video
            ref={videoRef}
            className="hero-media-video"
            muted
            loop
            playsInline
            preload="none"
            poster="/videos/devtecia-hero-poster.jpg"
            width={1280}
            height={720}
            aria-hidden="true"
            onPlaying={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onError={() => { setPlaying(false); setFailed(true); }}
          >
            <source src="/videos/devtecia-hero.webm" type="video/webm" />
            <source src="/videos/devtecia-hero.mp4" type="video/mp4" />
          </video>
        )}
        <div className="hero-media-header" aria-hidden="true">
          <span>{t.header[0]}</span><span>{t.header[1]}</span>
        </div>
        <div className="hero-media-footer">
          <p>{t.quote[0]}<br /><strong>{t.quote[1]}</strong></p>
          {showVideo && (
            <button className="hero-media-control" type="button" onClick={togglePlayback} aria-label={playing ? t.pauseLabel : t.playLabel}>
              <span aria-hidden="true">{playing ? 'Ⅱ' : '▷'}</span>
              {playing ? t.pause : t.play}
            </button>
          )}
        </div>
      </div>
      <figcaption><span>{t.caption[0]}</span><span>{t.caption[1]}</span></figcaption>
    </figure>
  );
}
