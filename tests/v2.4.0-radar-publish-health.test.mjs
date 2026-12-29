import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parse, stringify } from 'devalue';

import {
  collectRadarPublishHealth,
  getRadarEntriesFromStore,
  runRadarPublishHealthCheck,
  validateRadarPublishHealth,
} from '../script/radar-publish-health.js';

const DIGEST_ZERO = `sha256:${'0'.repeat(64)}`;

const makeEntry = (packId, slug, publishedDate = '2026-12-28', status = 'human_reviewed') => ({
  id: packId,
  digest: `digest-${packId}`,
  data: {
    schema_version: 1,
    pack_id: packId,
    slug,
    pack_type: 'daily_digest',
    title: `雷达样例 ${slug}`,
    summary: '用于 Radar 发布门禁测试的摘要。',
    published_date: publishedDate,
    topics: ['ai_products'],
    window: {
      start: '2026-12-27T12:00:00.000Z',
      end: '2026-12-28T03:00:00.000Z',
      time_basis: 'radar_observation',
    },
    profile_versions: ['2026-11-04.2'],
    discovery_profile_versions: [],
    item_counts: { event_groups: 4, projects: 0, products: 0 },
    status,
  },
});

const rawMarkdownFor = (entry) => {
  const { data } = entry;
  return `---
schema_version: 1
pack_id: ${data.pack_id}
slug: ${data.slug}
pack_type: daily_digest
title: ${data.title}
summary: ${data.summary}
published_date: ${data.published_date}
topics:
  - ai_products
window:
  start: 2026-12-27T12:00:00Z
  end: 2026-12-28T03:00:00Z
  time_basis: radar_observation
profile_versions:
  - 2026-11-04.2
discovery_profile_versions: []
item_counts:
  event_groups: 4
  projects: 0
  products: 0
status: ${data.status}
---

## 一、概览

正文内容。
`;
};

const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2));
};

const writeReleaseManifest = (distDir, publicEntries, mutateRadar) => {
  const packs = [...publicEntries]
    .sort((a, b) => (a.data.pack_id < b.data.pack_id ? -1 : 1))
    .map((entry) => ({
      pack_id: entry.data.pack_id,
      slug: entry.data.slug,
      published_date: entry.data.published_date,
      digest: String(entry.digest ?? ''),
    }));
  const radar = {
    content_digest: DIGEST_ZERO,
    content_entries: publicEntries.length,
    packs,
  };
  if (mutateRadar) mutateRadar(radar);
  writeJson(path.join(distDir, '.well-known', 'sj-release.json'), {
    schema: 1,
    source: 'github:example/repo',
    commit: 'deadbeef',
    commit_source: 'env',
    built_at: '2026-12-29T00:00:00.000Z',
    content_digest: DIGEST_ZERO,
    content_entries: 0,
    radar,
  });
};

const writeDistForRadar = (distDir, publicEntries, { mutateRadarManifest } = {}) => {
  fs.rmSync(path.join(distDir, 'radar'), { recursive: true, force: true });
  fs.mkdirSync(path.join(distDir, 'radar'), { recursive: true });

  const searchBlock =
    publicEntries.length > 0
      ? '<pagefind-config instance="radar" bundle-path="/radar-pagefind/"></pagefind-config>'
      : '';
  fs.writeFileSync(
    path.join(distDir, 'radar', 'index.html'),
    `<html><body><h1>雷达</h1>${searchBlock}</body></html>`
  );

  for (const entry of publicEntries) {
    const detailDir = path.join(distDir, 'radar', entry.data.slug);
    fs.mkdirSync(detailDir, { recursive: true });
    fs.writeFileSync(
      path.join(detailDir, 'index.html'),
      `<html><body><div data-pagefind-body=""><h1>${entry.data.title}</h1></div></body></html>`
    );
  }

  const items = publicEntries
    .map(
      (entry) =>
        `<item><title>${entry.data.title}</title><link>https://example.com/radar/${entry.data.slug}</link></item>`
    )
    .join('');
  fs.writeFileSync(
    path.join(distDir, 'radar', 'rss.xml'),
    `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>雷达</title><link>https://example.com/radar</link>${items}</channel></rss>`
  );

  fs.rmSync(path.join(distDir, 'radar-pagefind'), { recursive: true, force: true });
  if (publicEntries.length > 0) {
    writeJson(path.join(distDir, 'radar-pagefind', 'pagefind-entry.json'), {
      languages: { zh: { page_count: publicEntries.length } },
    });
  }

  writeReleaseManifest(distDir, publicEntries, mutateRadarManifest);
};

const createFixture = (t, initialEntries = []) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-publish-health-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const distDir = path.join(root, 'dist');
  const radarDir = path.join(root, 'src', 'content', 'radar');
  const storePath = path.join(root, 'node_modules', '.astro', 'data-store.json');
  fs.mkdirSync(path.join(distDir, 'blog', 'post-a'), { recursive: true });
  fs.mkdirSync(path.join(distDir, 'en'), { recursive: true });
  fs.mkdirSync(radarDir, { recursive: true });
  fs.writeFileSync(path.join(distDir, 'blog', 'post-a', 'index.html'), '<html>blog</html>');
  fs.writeFileSync(
    path.join(distDir, 'rss.xml'),
    '<rss><channel><link>https://example.com/</link><item><link>https://example.com/blog/post-a</link></item></channel></rss>'
  );
  fs.writeFileSync(
    path.join(distDir, 'en', 'rss.xml'),
    '<rss><channel><link>https://example.com/en</link><item><link>https://example.com/en/blog/post-a</link></item></channel></rss>'
  );
  writeJson(path.join(distDir, 'pagefind', 'pagefind-entry.json'), {
    languages: { zh: { page_count: 1 } },
  });

  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  const store = new Map([
    ['blog', new Map()],
    ['radar', new Map(initialEntries.map((entry) => [entry.id, entry]))],
  ]);
  fs.writeFileSync(storePath, stringify(store));

  const syncRaw = (entries) => {
    fs.rmSync(radarDir, { recursive: true, force: true });
    fs.mkdirSync(radarDir, { recursive: true });
    for (const entry of entries) {
      fs.writeFileSync(path.join(radarDir, `${entry.data.slug}.md`), rawMarkdownFor(entry));
    }
  };
  syncRaw(initialEntries);
  writeDistForRadar(distDir, initialEntries);

  return { root, distDir, radarDir, storePath, writeDistForRadar: (entries, opts) => writeDistForRadar(distDir, entries, opts), syncRaw };
};

test('getRadarEntriesFromStore tolerates missing radar collection or empty Map', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-store-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const storePath = path.join(root, 'data-store.json');

  fs.writeFileSync(storePath, stringify(new Map([['blog', new Map()]])));
  assert.deepEqual(getRadarEntriesFromStore(storePath), []);

  fs.writeFileSync(storePath, stringify(new Map([['radar', new Map()]])));
  assert.deepEqual(getRadarEntriesFromStore(storePath), []);

  fs.writeFileSync(storePath, stringify(new Map([['radar', 'broken']])));
  assert.throws(() => getRadarEntriesFromStore(storePath), /radar collection is not a Map/);
});

test('radar publish health passes for zero public entries and empty raw directory', (t) => {
  const fx = createFixture(t, []);
  const metrics = collectRadarPublishHealth({ entries: [], distDir: fx.distDir, radarDir: fx.radarDir });
  assert.deepEqual(validateRadarPublishHealth(metrics), []);
  assert.equal(metrics.publicEntries, 0);
  assert.equal(metrics.rawFileCount, 0);

  const run = runRadarPublishHealthCheck({ cwd: fx.root });
  assert.deepEqual(run.failures, []);

  // data-store 完全没有 radar key（如集合为空时 Astro 未写入）也视为 0 篇。
  fs.writeFileSync(fx.storePath, stringify(new Map([['blog', new Map()]])));
  assert.deepEqual(runRadarPublishHealthCheck({ cwd: fx.root }).failures, []);
});

test('radar publish health passes for one published radar sample', (t) => {
  const entry = makeEntry('rp-2026-12-28-sample-ai-infra', '2026-12-28-sample-ai-infra');
  const fx = createFixture(t, [entry]);
  const metrics = collectRadarPublishHealth({
    entries: [entry],
    distDir: fx.distDir,
    radarDir: fx.radarDir,
  });
  assert.equal(metrics.publicEntries, 1);
  assert.equal(metrics.rawFileCount, 1);
  assert.equal(metrics.radarPagefindIndexedPages, 1);
  assert.deepEqual(validateRadarPublishHealth(metrics), []);
  assert.deepEqual(runRadarPublishHealthCheck({ cwd: fx.root }).failures, []);
});

test('radar publish health rejects detail page, RSS and language route regressions', (t) => {
  const entry = makeEntry('rp-2026-12-28-a', 'a');
  const publicEntries = [entry];

  const scenarios = [
    ['missing detail html', (fx) => fs.rmSync(path.join(fx.distDir, 'radar', 'a'), { recursive: true }), /detail/i],
    ['detail html without pagefind body', (fx) => fs.writeFileSync(path.join(fx.distDir, 'radar', 'a', 'index.html'), '<html></html>'), /data-pagefind-body/],
    ['unexpected extra detail page', (fx) => {
      fs.mkdirSync(path.join(fx.distDir, 'radar', 'extra'), { recursive: true });
      fs.writeFileSync(path.join(fx.distDir, 'radar', 'extra', 'index.html'), '<div data-pagefind-body></div>');
    }, /radarDetailPageCount|unexpected radar detail/],
    ['index page carries pagefind body', (fx) => fs.appendFileSync(path.join(fx.distDir, 'radar', 'index.html'), '<div data-pagefind-body></div>'), /index\.html must not carry data-pagefind-body/],
    ['index page references /en/radar', (fx) => fs.appendFileSync(path.join(fx.distDir, 'radar', 'index.html'), '<a href="/en/radar">EN</a>'), /\/en\/radar/],
    ['missing radar rss', (fx) => fs.rmSync(path.join(fx.distDir, 'radar', 'rss.xml')), /rss\.xml/],
    ['radar rss item count mismatch', (fx) => fs.writeFileSync(path.join(fx.distDir, 'radar', 'rss.xml'), '<rss><channel><link>https://example.com/radar</link></channel></rss>'), /RSS <item> count/],
    ['radar rss wrong channel link', (fx) => fs.writeFileSync(path.join(fx.distDir, 'radar', 'rss.xml'), '<rss><channel><link>https://example.com/</link><item></item></channel></rss>'), /channel <link>/],
    ['dist/en/radar exists', (fx) => fs.mkdirSync(path.join(fx.distDir, 'en', 'radar'), { recursive: true }), /dist\/en\/radar must not exist/],
    ['missing radar pagefind when non-empty', (fx) => fs.rmSync(path.join(fx.distDir, 'radar-pagefind'), { recursive: true, force: true }), /radar-pagefind indexed pages/],
    ['wrong radar pagefind page count', (fx) => writeJson(path.join(fx.distDir, 'radar-pagefind', 'pagefind-entry.json'), { languages: { zh: { page_count: 5 } } }), /radar-pagefind indexed pages/],
  ];

  for (const [name, mutate, expectedPattern] of scenarios) {
    const fx = createFixture(t, publicEntries);
    mutate(fx);
    const failures = validateRadarPublishHealth(
      collectRadarPublishHealth({ entries: publicEntries, distDir: fx.distDir, radarDir: fx.radarDir })
    );
    assert.ok(failures.length > 0, `${name} must fail`);
    assert.ok(
      failures.some((failure) => expectedPattern.test(failure)),
      `${name} expected pattern ${expectedPattern}, got: ${failures.join(' | ')}`
    );
  }
});

test('radar publish health rejects empty-set radar-pagefind leftovers', (t) => {
  const fx = createFixture(t, []);
  fs.mkdirSync(path.join(fx.distDir, 'radar-pagefind'), { recursive: true });
  let failures = validateRadarPublishHealth(
    collectRadarPublishHealth({ entries: [], distDir: fx.distDir, radarDir: fx.radarDir })
  );
  assert.ok(failures.some((f) => f.includes('dist/radar-pagefind must not exist')));

  fs.rmSync(path.join(fx.distDir, 'radar-pagefind'), { recursive: true, force: true });
  fs.appendFileSync(
    path.join(fx.distDir, 'radar', 'index.html'),
    '<pagefind-config bundle-path="/radar-pagefind/"></pagefind-config>'
  );
  failures = validateRadarPublishHealth(
    collectRadarPublishHealth({ entries: [], distDir: fx.distDir, radarDir: fx.radarDir })
  );
  assert.ok(failures.some((f) => f.includes('must not reference /radar-pagefind/')));
});

test('radar publish health rejects blog RSS and blog Pagefind contamination', (t) => {
  const entry = makeEntry('rp-2026-12-28-a', 'a');
  const fx1 = createFixture(t, [entry]);
  fs.writeFileSync(
    path.join(fx1.distDir, 'rss.xml'),
    '<rss><channel><item><link>https://example.com/radar/a</link></item></channel></rss>'
  );
  let failures = validateRadarPublishHealth(
    collectRadarPublishHealth({ entries: [entry], distDir: fx1.distDir, radarDir: fx1.radarDir })
  );
  assert.ok(failures.some((f) => f.includes('blog RSS')));

  const fx2 = createFixture(t, [entry]);
  fs.writeFileSync(
    path.join(fx2.distDir, 'en', 'rss.xml'),
    '<rss><channel><item><link>https://example.com/radar/a</link></item></channel></rss>'
  );
  failures = validateRadarPublishHealth(
    collectRadarPublishHealth({ entries: [entry], distDir: fx2.distDir, radarDir: fx2.radarDir })
  );
  assert.ok(failures.some((f) => f.includes('blog RSS')));

  const fx3 = createFixture(t, [entry]);
  writeJson(path.join(fx3.distDir, 'pagefind', 'pagefind-entry.json'), {
    languages: { zh: { page_count: 1 }, en: { page_count: 1 } },
  });
  failures = validateRadarPublishHealth(
    collectRadarPublishHealth({ entries: [entry], distDir: fx3.distDir, radarDir: fx3.radarDir })
  );
  assert.ok(failures.some((f) => f.includes('blog pagefind indexed pages')));
});

test('radar publish health rejects missing or mismatched sj-release.json radar summary', (t) => {
  const entry = makeEntry('rp-2026-12-28-a', 'a');
  const variants = [
    ['missing radar key', (manifest) => { delete manifest.radar; }, /missing a valid radar summary/],
    ['bad digest format', (manifest) => { manifest.radar.content_digest = 'md5:abc'; }, /radar\.content_digest/],
    ['wrong content_entries', (manifest) => { manifest.radar.content_entries = 99; }, /radar\.content_entries/],
    ['wrong packs slugs', (manifest) => { manifest.radar.packs = [{ pack_id: entry.data.pack_id, slug: 'wrong' }]; }, /radar\.packs/],
  ];

  for (const [name, mutate, pattern] of variants) {
    const fx = createFixture(t, [entry]);
    const manifestFile = path.join(fx.distDir, '.well-known', 'sj-release.json');
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    mutate(manifest);
    writeJson(manifestFile, manifest);
    const failures = validateRadarPublishHealth(
      collectRadarPublishHealth({ entries: [entry], distDir: fx.distDir, radarDir: fx.radarDir })
    );
    assert.ok(failures.some((f) => pattern.test(f)), `${name} must fail, got ${failures.join(' | ')}`);
  }

  const fxMalformed = createFixture(t, [entry]);
  fs.writeFileSync(
    path.join(fxMalformed.distDir, '.well-known', 'sj-release.json'),
    '{broken json'
  );
  const malformedFailures = validateRadarPublishHealth(
    collectRadarPublishHealth({ entries: [entry], distDir: fxMalformed.distDir, radarDir: fxMalformed.radarDir })
  );
  assert.ok(malformedFailures.some((f) => f.includes('sj-release.json')));
});

test('radar publish health surfaces raw file integrity and review status failures', (t) => {
  const entry = makeEntry('rp-2026-12-28-a', 'a');
  const fx = createFixture(t, [entry]);
  // 第二个原始文件含重复 slug（模拟 glob loader 静默覆盖导致 store 仍只有 1 条的场景）。
  const collidingRaw = rawMarkdownFor(entry).replace(
    'pack_id: rp-2026-12-28-a',
    'pack_id: rp-2026-12-28-b'
  );
  fs.writeFileSync(path.join(fx.radarDir, 'nested-copy.md'), collidingRaw);
  let metrics = collectRadarPublishHealth({ entries: [entry], distDir: fx.distDir, radarDir: fx.radarDir });
  assert.equal(metrics.duplicateSlugs, 1);
  assert.ok(validateRadarPublishHealth(metrics).some((f) => f.includes('duplicateSlugs=')));

  fs.writeFileSync(
    path.join(fx.radarDir, 'draft.md'),
    rawMarkdownFor(makeEntry('rp-2026-12-28-draft', 'draft', '2026-12-28', 'draft'))
  );
  metrics = collectRadarPublishHealth({ entries: [entry], distDir: fx.distDir, radarDir: fx.radarDir });
  assert.ok(metrics.unreviewedEntries >= 1);
  assert.ok(validateRadarPublishHealth(metrics).some((f) => f.includes('unreviewedEntries=')));
});

test('devalue roundtrip shape from store matches entries input', () => {
  const entry = makeEntry('rp-2026-12-28-a', 'a');
  const parsed = parse(stringify(new Map([['radar', new Map([[entry.id, entry]])]])));
  assert.ok(parsed.get('radar') instanceof Map);
  assert.equal([...parsed.get('radar').values()][0].data.slug, 'a');
});
