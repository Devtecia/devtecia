import assert from 'node:assert/strict';
import test from 'node:test';
import { HERO_VIDEO_QUERY, shouldMountHeroVideo, shouldPlayHero } from '../app/components/hero-media';

test('motion preference must be resolved before loading or playing video', () => {
  assert.equal(shouldPlayHero(null, false), false);
  assert.equal(shouldPlayHero(true, false), false);
  assert.equal(shouldPlayHero(false, false), true);
});

test('manual pause always prevents automatic playback', () => {
  assert.equal(shouldPlayHero(false, true), false);
  assert.equal(shouldPlayHero(true, true), false);
  assert.equal(shouldPlayHero(null, true), false);
});

test('the video only exists on wide screens with motion allowed, so phones never download it', () => {
  assert.equal(HERO_VIDEO_QUERY, '(min-width: 601px)');
  assert.equal(shouldMountHeroVideo(true, false), true);
  for (const wide of [null, false, true]) for (const reducedMotion of [null, true, false]) {
    if (wide === true && reducedMotion === false) continue;
    assert.equal(shouldMountHeroVideo(wide, reducedMotion), false, JSON.stringify({ wide, reducedMotion }));
  }
});

test('server markup is a still frame: no video element, sources or autoplay', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { default: HeroMedia } = await import('../app/components/hero-media');
  const markup = renderToStaticMarkup(createElement(HeroMedia));
  assert.match(markup, /<img class="hero-media-image" src="\/videos\/devtecia-hero-poster\.jpg" alt="[^"]+" width="1280" height="720"\/>/);
  assert.doesNotMatch(markup, /<video|<source|autoplay|\.webm|\.mp4/i);
  assert.doesNotMatch(markup, /<button/);
});
