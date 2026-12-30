import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  RADAR_STANDARD_TOPICS,
  getRadarInlineTopicClass,
  getRadarTopicBadgeClass,
  getRadarTopicFilterClass,
} from '../src/utils/radarTopicStyles.ts';

const read = (relativePath) =>
  readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8');

test('Init.ts removes SmoothScroll wheel hijack while BackTop keeps vhlenis guards', () => {
  const initSource = read('src/scripts/Init.ts');
  assert.doesNotMatch(initSource, /import\s+SmoothScroll\b/);
  assert.doesNotMatch(initSource, /SmoothScroll\s*\(/);
  assert.doesNotMatch(initSource, /smoothscroll\.min\.js/i);

  const backTopSource = read('src/scripts/BackTop.ts');
  assert.match(backTopSource, /vhlenis/);
});

test('globals.css uses a soft 24px background grid instead of the dense 8px grid', () => {
  const css = read('src/styles/globals.css');
  assert.match(css, /width='24' height='24'/);
  assert.match(css, /rgb\(0 0 0 \/ 0\.035\)/);
  assert.match(css, /rgb\(255 255 255 \/ 0\.025\)/);
  assert.doesNotMatch(css, /width='8' height='8'/);
});

test('radarTopicStyles covers all 8 standard Chinese topics with distinct palettes and zinc fallback', () => {
  const expected = [
    ['AI编码与Agent', 'indigo'],
    ['模型与推理', 'violet'],
    ['独立开发与产品', 'emerald'],
    ['知识与记忆工具', 'sky'],
    ['内容出海与视觉', 'rose'],
    ['基础设施与安全', 'teal'],
    ['宏观与投资', 'amber'],
    ['AI与人文生活', 'orange'],
  ];

  assert.deepEqual([...RADAR_STANDARD_TOPICS], expected.map(([topic]) => topic));
  const badgeClasses = new Set();
  for (const [topic, family] of expected) {
    const badge = getRadarTopicBadgeClass(topic);
    const filter = getRadarTopicFilterClass(topic);
    const inline = getRadarInlineTopicClass(topic);
    badgeClasses.add(badge);
    assert.match(badge, new RegExp(`\\bbg-${family}-50\\b`));
    assert.match(badge, /dark:/);
    assert.match(filter, /aria-pressed:/);
    assert.match(inline, /\bradar-inline-topic\b/);
    assert.match(inline, /\bfont-sans\b/);
    assert.match(inline, /before:content-none/);
  }
  assert.equal(badgeClasses.size, 8);

  const fallback = getRadarTopicBadgeClass('未知自定义主题');
  assert.match(fallback, /\bbg-zinc-50\b/);
  assert.ok(!badgeClasses.has(fallback));
});

test('/radar index keeps one compact toolbar, radar pagefind isolation and filter hooks', () => {
  const source = read('src/pages/radar/index.astro');
  assert.doesNotMatch(source, /data-pagefind-body/);
  assert.match(source, /<pagefind-config instance="radar" bundle-path="\/radar-pagefind\/"><\/pagefind-config>/);
  assert.match(source, /data-pagefind-ignore/);

  assert.equal(source.match(/class="radar-toolbar /g)?.length, 1);
  assert.doesNotMatch(source, />搜索雷达</);
  assert.doesNotMatch(source, /default-message=\{t\('radar\.searchDefault'\)\}/);
  assert.match(source, /<pagefind-input\s+instance="radar"/);
  assert.match(source, /<pagefind-summary instance="radar">/);
  assert.match(source, /<pagefind-results instance="radar"/);
  assert.match(source, /data-radar-filter-root/);
  assert.match(source, /getRadarTopicFilterClass\(topic\)/);
  assert.match(source, /getRadarTopicBadgeClass\(topic\)/);
  assert.match(source, /astro:page-load/);
});

test('/radar detail hides machine provenance inside collapsed details and styles radar-prose only', () => {
  const source = read('src/pages/radar/[slug].astro');
  assert.match(source, /data-pagefind-body/);
  assert.match(source, /data-pagefind-ignore/);

  const detailsStart = source.indexOf('<details');
  const detailsEnd = source.indexOf('</details>');
  assert.ok(detailsStart > -1 && detailsEnd > detailsStart);

  const mainHeaderBeforeDetails = source.slice(source.indexOf('<header'), detailsStart);
  assert.doesNotMatch(mainHeaderBeforeDetails, /data\.window\.(start|end)/);
  assert.doesNotMatch(mainHeaderBeforeDetails, /radar_observation|pack_id/);
  assert.doesNotMatch(mainHeaderBeforeDetails, /Interest Profile|Discovery Profile/);

  const detailsBlock = source.slice(detailsStart, detailsEnd);
  assert.doesNotMatch(detailsBlock.match(/^<details[^>]*>/)?.[0] ?? '', /\sopen(?:\s|=|$)/);
  assert.match(detailsBlock, /查看溯源信息/);
  assert.match(detailsBlock, /data\.window\.start/);
  assert.match(detailsBlock, /data\.window\.time_basis/);
  assert.match(detailsBlock, /data\.pack_id/);
  assert.match(detailsBlock, /Interest Profile/);
  assert.match(detailsBlock, /Discovery Profile/);

  assert.match(source, /class="radar-prose prose /);
  assert.doesNotMatch(source, /lg:prose-xl/);
  assert.match(source, /\.radar-prose blockquote\s*\{[^}]*font-style:\s*normal/s);
  assert.match(source, /\.radar-prose blockquote\s*\{[^}]*quotes:\s*none/s);
  assert.match(source, /\.radar-prose blockquote\s*\{[^}]*font-size:\s*0\.94rem/s);
  assert.match(source, /\.radar-prose blockquote p:first-of-type::before,\s*\n\s*\.radar-prose blockquote p:last-of-type::after\s*\{\s*content:\s*none/s);
  assert.match(source, /border-left:\s*3px solid/);
  assert.match(source, /topicSet\.has\(topic\)/);
  assert.match(source, /getRadarInlineTopicClass\(topic\)/);
});
