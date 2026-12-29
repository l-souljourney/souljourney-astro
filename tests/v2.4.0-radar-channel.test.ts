import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  collectRadarRawFileIntegrity,
  parseRadarFrontmatter,
  validateRadarRawContent,
} from '../src/utils/radarContentIntegrity.js';
import { getPublishedRadarEntries } from '../src/utils/radarPublishSet.js';
import {
  buildRadarReleaseSummary,
  buildReleaseManifest,
  computeContentDigest,
  computeRadarContentDigest,
} from '../src/utils/releaseIdentity.js';
import { PAGEFIND_ARTICLE_GLOBS } from '../src/integrations/pagefindArticlesOnly.mjs';
import { PAGEFIND_RADAR_GLOBS } from '../src/integrations/pagefindRadarOnly.mjs';

const readSource = (relativePath: string) =>
  fs.readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8');

const REPO_RADAR_DIR = new URL('../src/content/radar/', import.meta.url).pathname;

const BASE_YAML = `schema_version: 1
pack_id: rp-2026-12-28-pack-a
slug: 2026-12-28-pack-a
pack_type: weekly_digest
title: 2026-12-28 雷达周报样例
summary: 覆盖观测窗内人工审核通过的公开事件组摘要。
published_date: 2026-12-28
topics:
  - ai_products
window:
  start: 2026-12-21T00:00:00Z
  end: 2026-12-28T00:00:00Z
  time_basis: radar_observation
profile_versions:
  - 2026-11-04.2
discovery_profile_versions: []
item_counts:
  event_groups: 3
  projects: 1
  products: 0
status: human_reviewed
`;

const makeRaw = ({
  transform = (yaml: string) => yaml,
  body = '## 一、概览\n\n- 证据单元：``source_id: hackernews``（`official_primary`）\n',
}: {
  transform?: (yaml: string) => string;
  body?: string;
} = {}) => `---\n${transform(BASE_YAML)}---\n\n${body}`;

const withTempDir = (t: { after: (fn: () => void) => void }, prefix: string, fn: (dir: string) => void) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fn(dir);
};

const writeRawFiles = (dir: string, files: Record<string, string>) => {
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(dir, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
};

test('radarContentIntegrity accepts the repository src/content/radar files', () => {
  const report = collectRadarRawFileIntegrity(REPO_RADAR_DIR);
  // 空集合与有样例两种工作区状态都必须合法；非空时 files 逐项 ok 由 integrityErrors 为空保证。
  assert.ok(report.rawFileCount >= 0);
  assert.equal(report.duplicatePackIds, 0);
  assert.equal(report.duplicateSlugs, 0);
  assert.equal(report.unreviewedEntries, 0);
  assert.deepEqual(report.integrityErrors, []);
});

test('radarContentIntegrity supports quoted scalars, optional fields and empty block targets', () => {
  const raw = makeRaw({
    transform: (yaml) =>
      yaml
        .replace('title: 2026-12-28 雷达周报样例', 'title: "含 \\"引号\\" 与 # 井号、: 冒号"')
        .replace('summary: 覆盖观测窗内人工审核通过的公开事件组摘要。', "summary: '单引号 ''转义'' 测试'")
        .replace('published_date: 2026-12-28\n', 'published_date: 2026-12-28\nupdated_date: 2026-12-29\nrevision_note: 重大勘误说明\n')
        .replace('topics:\n  - ai_products\n', 'topics: []\n'),
  });
  const result = validateRadarRawContent(raw);
  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
  assert.equal(result.data?.title, '含 "引号" 与 # 井号、: 冒号');
  assert.equal(result.data?.summary, "单引号 '转义' 测试");
});

test('radarContentIntegrity treats missing and empty directories as valid empty sets', (t) => {
  withTempDir(t, 'radar-empty-', (dir) => {
    const emptyDir = path.join(dir, 'empty');
    fs.mkdirSync(path.join(emptyDir, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(emptyDir, 'notes.txt'), 'not markdown');
    const report = collectRadarRawFileIntegrity(emptyDir);
    assert.equal(report.rawFileCount, 0);
    assert.equal(report.duplicatePackIds, 0);
    assert.equal(report.duplicateSlugs, 0);
    assert.equal(report.unreviewedEntries, 0);
    assert.deepEqual(report.integrityErrors, []);

    const missing = collectRadarRawFileIntegrity(path.join(dir, 'does-not-exist'));
    assert.equal(missing.rawFileCount, 0);
    assert.deepEqual(missing.integrityErrors, []);
  });
});

test('radarContentIntegrity enforces 1:1 uniqueness on raw pack_id and slug', (t) => {
  withTempDir(t, 'radar-dups-', (dir) => {
    const rawA = makeRaw();
    const samePack = makeRaw({ transform: (y) => y.replace('slug: 2026-12-28-pack-a', 'slug: 2026-12-28-pack-b') });
    const sameSlug = makeRaw({ transform: (y) => y.replace('pack_id: rp-2026-12-28-pack-a', 'pack_id: rp-2026-12-28-pack-c') });
    writeRawFiles(dir, { 'a.md': rawA, 'nested/b.md': samePack });
    let report = collectRadarRawFileIntegrity(dir);
    assert.equal(report.rawFileCount, 2);
    assert.ok(report.duplicatePackIds > 0);
    assert.equal(report.duplicateSlugs, 0);

    writeRawFiles(dir, { 'c.md': sameSlug });
    report = collectRadarRawFileIntegrity(dir);
    assert.ok(report.duplicateSlugs > 0);
  });
});

test('radarContentIntegrity rejects duplicate YAML keys including nested keys', () => {
  assert.throws(() => parseRadarFrontmatter('slug: a\nslug: b\n'), /duplicate YAML key "slug"/);
  const topDup = makeRaw({
    transform: (y) => y.replace('pack_id: rp-2026-12-28-pack-a\n', 'pack_id: rp-2026-12-28-pack-a\npack_id: rp-2026-12-28-pack-x\n'),
  });
  assert.equal(validateRadarRawContent(topDup).ok, false);

  const nestedDup = makeRaw({
    transform: (y) => y.replace('  time_basis: radar_observation\n', '  time_basis: radar_observation\n  time_basis: manual_selection\n'),
  });
  const nestedResult = validateRadarRawContent(nestedDup);
  assert.equal(nestedResult.ok, false);
  assert.ok(nestedResult.errors.some((err) => err.includes('duplicate YAML key "time_basis"')));
});

test('radarContentIntegrity rejects schema violations and forbidden fields', () => {
  const cases: Array<[string, (y: string) => string]> = [
    ['items field', (y) => `${y}items: []\n`],
    ['unknown field', (y) => `${y}unknown_field: value\n`],
    ['nested unknown field', (y) => y.replace('  end: 2026-12-28T00:00:00Z\n', '  end: 2026-12-28T00:00:00Z\n  extra: nope\n')],
    ['non human_reviewed status', (y) => y.replace('status: human_reviewed', 'status: draft')],
    ['updated_date before published_date', (y) => y.replace('published_date: 2026-12-28\n', 'published_date: 2026-12-28\nupdated_date: 2026-12-27\n')],
    ['impossible calendar date', (y) => y.replace('published_date: 2026-12-28', 'published_date: 2026-02-30')],
    ['invalid schema_version', (y) => y.replace('schema_version: 1', 'schema_version: 2')],
    ['invalid pack_id', (y) => y.replace('pack_id: rp-2026-12-28-pack-a', 'pack_id: bad-pack-id')],
    ['invalid slug', (y) => y.replace('slug: 2026-12-28-pack-a', 'slug: Bad_Slug')],
    ['invalid pack_type', (y) => y.replace('pack_type: weekly_digest', 'pack_type: monthly_digest')],
    ['empty title', (y) => y.replace('title: 2026-12-28 雷达周报样例', 'title: ""')],
    ['negative item count', (y) => y.replace('  projects: 1', '  projects: -1')],
    ['non integer item count', (y) => y.replace('  products: 0', '  products: 1.5')],
    ['invalid time_basis', (y) => y.replace('  time_basis: radar_observation', '  time_basis: crawl_time')],
  ];

  for (const [label, transform] of cases) {
    const result = validateRadarRawContent(makeRaw({ transform }));
    assert.equal(result.ok, false, `${label} must be rejected`);
    assert.ok(result.errors.length > 0);
  }
});

test('radarContentIntegrity rejects duplicate H1, embedded frontmatter, XSS and leaked markers', () => {
  const bodies: Array<[string, string]> = [
    ['duplicate H1', '# 重复标题\n\n正文'],
    ['duplicate frontmatter block', '---\ntitle: 嵌入\ndate: 2026-12-28\ncategories: ai-era\n---\n\n## 正文\n'],
    ['duplicate frontmatter keys without fences', 'title: 嵌入\ndate: 2026-12-28\ncategories: ai-era\n\n## 正文\n'],
    ['script tag', '## 正文\n\n<script>alert(1)</script>\n'],
    ['iframe tag', '## 正文\n\n<iframe src="https://example.com"></iframe>\n'],
    ['object/embed tag', '## 正文\n\n<object data="x"></object><embed src="x">\n'],
    ['onerror attribute', '## 正文\n\n<img src="x" onerror="alert(1)">\n'],
    ['onload attribute', '## 正文\n\n<body onload="alert(1)">x</body>\n'],
    ['javascript link', '## 正文\n\n[点击](javascript:alert(1))\n'],
    ['vbscript link', '## 正文\n\n<a href="vbscript:msgbox(1)">x</a>\n'],
    ['data link', '## 正文\n\n[点击](data:text/html,<script>alert(1)</script>)\n'],
    ['aihot leak', '## 正文\n\n- 来源：`source_id: aihot`\n'],
    ['upstream_aggregate leak', '## 正文\n\n- 证据等级：`evidence_grade: upstream_aggregate`\n'],
  ];

  for (const [label, body] of bodies) {
    const result = validateRadarRawContent(makeRaw({ body }));
    assert.equal(result.ok, false, `${label} must be rejected in body`);
  }
});

test('radarPublishSet only releases human_reviewed entries with deterministic ordering', () => {
  const makeEntry = (id: string, pack_id: string, published_date: string, updated_date?: string, status = 'human_reviewed') => ({
    id,
    data: {
      pack_id,
      slug: `${pack_id}-slug`,
      status,
      pack_type: 'daily_digest' as const,
      published_date,
      ...(updated_date ? { updated_date } : {}),
      topics: [],
    },
  });

  const input = [
    makeEntry('1', 'rp-2026-12-26-b', '2026-12-26'),
    makeEntry('2', 'rp-2026-12-27-draft', '2026-12-27', undefined, 'draft'),
    makeEntry('3', 'rp-2026-12-28-c', '2026-12-28', '2026-12-28'),
    makeEntry('4', 'rp-2026-12-28-a', '2026-12-28', '2026-12-28'),
    makeEntry('5', 'rp-2026-12-28-old', '2026-12-28', '2026-12-29'),
    makeEntry('6', 'rp-2026-12-28-noupd', '2026-12-28'),
  ];

  const published = getPublishedRadarEntries(input);
  assert.deepEqual(
    published.map((entry) => entry.data.pack_id),
    ['rp-2026-12-28-old', 'rp-2026-12-28-a', 'rp-2026-12-28-c', 'rp-2026-12-28-noupd', 'rp-2026-12-26-b']
  );

  const reversed = getPublishedRadarEntries([...input].reverse());
  assert.deepEqual(reversed, published, 'sort result must be independent of input order');
});

test('releaseIdentity radar summary and digest are deterministic, order-independent and sensitive', () => {
  const radarEntries = [
    { pack_id: 'rp-b', slug: 'b', published_date: '2026-12-28', digest: 'bbbb' },
    { pack_id: 'rp-a', slug: 'a', published_date: '2026-12-27', updated_date: '2026-12-28', digest: 42 },
  ];

  const digest = computeRadarContentDigest(radarEntries);
  assert.match(digest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(computeRadarContentDigest([...radarEntries].reverse()), digest);
  assert.notEqual(
    computeRadarContentDigest([{ ...radarEntries[0], digest: 'changed' }, radarEntries[1]]),
    digest
  );
  assert.notEqual(computeRadarContentDigest(radarEntries.slice(0, 1)), digest);
  assert.notEqual(
    computeRadarContentDigest([...radarEntries, { ...radarEntries[1], pack_id: 'rp-c' }]),
    digest
  );
  assert.match(computeRadarContentDigest([]), /^sha256:[0-9a-f]{64}$/);

  const summary = buildRadarReleaseSummary(radarEntries);
  assert.equal(summary.content_digest, digest);
  assert.equal(summary.content_entries, 2);
  assert.deepEqual(summary.packs, [
    { pack_id: 'rp-a', slug: 'a', published_date: '2026-12-27', updated_date: '2026-12-28', digest: '42' },
    { pack_id: 'rp-b', slug: 'b', published_date: '2026-12-28', digest: 'bbbb' },
  ]);
  assert.deepEqual(buildRadarReleaseSummary([]), {
    content_digest: computeRadarContentDigest([]),
    content_entries: 0,
    packs: [],
  });
});

test('buildReleaseManifest keeps legacy shape unchanged and isolates blog digest from radar', () => {
  const blogEntries = [{ id: 'zh::obs::post', digest: 'aaaa' }];
  const base = buildReleaseManifest({
    source: 'github:example/repo',
    entries: blogEntries,
    builtAt: '2026-12-29T00:00:00.000Z',
    env: { GITHUB_SHA: 'deadbeef' },
  });

  assert.deepEqual(Object.keys(base).sort(), [
    'built_at',
    'commit',
    'commit_source',
    'content_digest',
    'content_entries',
    'schema',
    'source',
  ]);
  assert.equal('radar' in base, false);

  const emptyRadar = buildReleaseManifest({
    source: 'github:example/repo',
    entries: blogEntries,
    builtAt: '2026-12-29T00:00:00.000Z',
    env: { GITHUB_SHA: 'deadbeef' },
    radarEntries: [],
  });
  assert.equal(emptyRadar.content_digest, base.content_digest);
  assert.equal(emptyRadar.content_entries, base.content_entries);
  assert.equal(emptyRadar.radar?.content_entries, 0);
  assert.deepEqual(emptyRadar.radar?.packs, []);

  const radarEntries = [{ pack_id: 'rp-a', slug: 'a', published_date: '2026-12-28', digest: '111' }];
  const withRadar = buildReleaseManifest({
    source: 'github:example/repo',
    entries: blogEntries,
    builtAt: '2026-12-29T00:00:00.000Z',
    env: { GITHUB_SHA: 'deadbeef' },
    radarEntries,
  });
  const editedRadar = buildReleaseManifest({
    source: 'github:example/repo',
    entries: blogEntries,
    builtAt: '2026-12-29T00:00:00.000Z',
    env: { GITHUB_SHA: 'deadbeef' },
    radarEntries: [{ ...radarEntries[0], digest: '222' }],
  });

  assert.notEqual(withRadar.radar?.content_digest, editedRadar.radar?.content_digest);
  assert.equal(withRadar.content_digest, base.content_digest);
  assert.equal(editedRadar.content_digest, base.content_digest);
  assert.equal(computeContentDigest(blogEntries), base.content_digest);
});

test('navigation components filter zhOnly and suppress language switching on /radar', () => {
  const header = readSource('src/components/Header/Header.astro');
  const mobileSidebar = readSource('src/components/MobileSidebar/MobileSidebar.astro');

  assert.match(header, /Navs\.filter\(\(item\)\s*=>\s*lang\s*===\s*['"]zh['"]\s*\|\|\s*!item\.zhOnly\)/);
  assert.match(mobileSidebar, /Navs\.filter\(\(item\)\s*=>\s*lang\s*===\s*['"]zh['"]\s*\|\|\s*!item\.zhOnly\)/);
  assert.match(header, /isRadarRoute/);
  assert.match(header, /showLanguageSwitch\s*=\s*!isRadarRoute\s*&&/);
  assert.match(header, /\{showLanguageSwitch\s*&&\s*\(/);
  assert.match(mobileSidebar, /class="main[^"]*overflow-y-auto[^"]*"/);
});

test('Head zhOnly and /radar suppress hreflang en and use /radar/rss.xml', () => {
  const head = readSource('src/components/Head/Head.astro');
  const isZhOnlyIndex = head.indexOf('const isZhOnly');
  assert.ok(isZhOnlyIndex > -1);
  for (const varName of ['zhAltURL', 'enAltURL', 'xDefaultHref']) {
    assert.ok(isZhOnlyIndex < head.indexOf(`const ${varName}`), `isZhOnly must be computed before ${varName}`);
  }
  assert.match(head, /const isZhOnly\s*=\s*Boolean\(zhOnly\)\s*\|\|\s*isRadarPath/);
  assert.match(head, /const enAltURL\s*=\s*isZhOnly\s*\?\s*null/);
  assert.match(head, /hreflang="en"/);
  assert.match(head, /isZhOnly\s*\?\s*\(rssHref\s*\|\|\s*['"]\/radar\/rss\.xml['"]\)/);
});

test('Pagefind radar integration and radar templates keep index boundaries', () => {
  const radarIntegration = readSource('src/integrations/pagefindRadarOnly.mjs');
  const radarIndexPage = readSource('src/pages/radar/index.astro');
  const radarDetailPage = readSource('src/pages/radar/[slug].astro');

  assert.deepEqual([...PAGEFIND_RADAR_GLOBS], ['radar/*/index.html']);
  assert.deepEqual([...PAGEFIND_ARTICLE_GLOBS], ['blog/**/index.html', 'en/blog/**/index.html']);
  assert.match(radarIntegration, /throw new Error/);
  assert.doesNotMatch(radarIntegration, /blog\/\*\*\/index\.html/);

  assert.doesNotMatch(radarIndexPage, /data-pagefind-body/);
  assert.match(radarIndexPage, /getPublishedRadarEntries/);
  assert.match(radarDetailPage, /data-pagefind-body/);
  assert.match(radarDetailPage, /tocDepths=\{\[[^\]]*\b2\b[^\]]*\]\}/);
  assert.match(radarDetailPage, /getPublishedRadarEntries/);

  const radarRss = readSource('src/pages/radar/rss.xml.ts');
  assert.match(radarRss, /getPublishedRadarEntries/);
  assert.match(radarRss, /\/radar\/\$\{entry\.data\.slug\}/);
});

test('zh home exposes /radar while en home has no radar links', () => {
  const zhHome = readSource('src/pages/index.astro');
  const enHome = readSource('src/pages/en/index.astro');
  assert.match(zhHome, /href=["']\/radar["']/);
  assert.doesNotMatch(enHome, /\/radar/);
});
