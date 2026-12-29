import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'devalue';

import { collectRadarRawFileIntegrity } from '../src/utils/radarContentIntegrityCore.mjs';

const BLOG_AGGREGATE_SEGMENTS = new Set(['categories', 'tag', 'archives']);
const PAGE_FIND_BODY_RE = /\bdata-pagefind-body(?:[\s=>]|$)/;
const RELEASE_DIGEST_RE = /^sha256:[0-9a-f]{64}$/;

export const getRadarEntriesFromStore = (storePath) => {
	if (!fs.existsSync(storePath)) {
		throw new Error(`data store not found: ${storePath}`);
	}
	const raw = fs.readFileSync(storePath, 'utf8');
	const store = parse(raw);
	if (!(store instanceof Map)) {
		throw new Error('invalid data-store structure: root is not Map');
	}
	const radar = store.get('radar');
	if (radar === undefined || radar === null) {
		return [];
	}
	if (!(radar instanceof Map)) {
		throw new Error('invalid data-store structure: radar collection is not a Map');
	}
	return [...radar.values()];
};

const readTextIfExists = (filePath) =>
	fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';

const countBlogArticleRoutes = (distDir) => {
	const roots = [path.join(distDir, 'blog'), path.join(distDir, 'en', 'blog')];
	let count = 0;
	for (const root of roots) {
		if (!fs.existsSync(root)) continue;
		for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
			if (!entry.isDirectory() || BLOG_AGGREGATE_SEGMENTS.has(entry.name)) continue;
			if (fs.existsSync(path.join(root, entry.name, 'index.html'))) {
				count += 1;
			}
		}
	}
	return count;
};

const readPagefindIndexedPages = (entryFile) => {
	if (!fs.existsSync(entryFile)) return -1;
	try {
		const entry = JSON.parse(fs.readFileSync(entryFile, 'utf8'));
		if (!entry?.languages || typeof entry.languages !== 'object') return -1;
		return Object.values(entry.languages).reduce(
			(sum, language) =>
				sum + (Number.isFinite(language?.page_count) ? language.page_count : 0),
			0
		);
	} catch {
		return -1;
	}
};

const isRadarChannelLink = (value) => {
	const link = String(value ?? '').trim();
	if (link === '/radar') return true;
	try {
		return new URL(link).pathname.replace(/\/+$/, '') === '/radar';
	} catch {
		return false;
	}
};

const readRadarRssInfo = (rssFile) => {
	if (!fs.existsSync(rssFile)) {
		return { exists: false, items: 0, channelLinkOk: false };
	}
	const xml = fs.readFileSync(rssFile, 'utf8');
	const firstItemIndex = xml.search(/<item(?:\s|>)/);
	const channelHead = firstItemIndex === -1 ? xml : xml.slice(0, firstItemIndex);
	const linkMatch = channelHead.match(/<link>([^<]*)<\/link>/);
	const itemMatches = xml.match(/<item(?:\s[^>]*)?>/g);
	return {
		exists: true,
		items: itemMatches?.length ?? 0,
		channelLinkOk: isRadarChannelLink(linkMatch?.[1]),
	};
};

const readReleaseRadarFields = (distDir, publicCount, publicEntries) => {
	const manifestFile = path.join(distDir, '.well-known', 'sj-release.json');
	let radar = null;
	if (fs.existsSync(manifestFile)) {
		try {
			radar = JSON.parse(fs.readFileSync(manifestFile, 'utf8'))?.radar ?? null;
		} catch {
			radar = null;
		}
	}
	const isObject = radar !== null && typeof radar === 'object' && !Array.isArray(radar);
	const expectedPairs = publicEntries
		.map((entry) => JSON.stringify([String(entry?.data?.pack_id ?? ''), String(entry?.data?.slug ?? '')]))
		.sort();
	const actualPairs = isObject && Array.isArray(radar.packs)
		? radar.packs
			.map((pack) => JSON.stringify([String(pack?.pack_id ?? ''), String(pack?.slug ?? '')]))
			.sort()
		: [];

	return {
		releaseRadarPresent: isObject,
		releaseRadarDigestValid:
			isObject && typeof radar.content_digest === 'string' && RELEASE_DIGEST_RE.test(radar.content_digest),
		releaseRadarEntriesMatch: isObject && radar.content_entries === publicCount,
		releaseRadarPacksMatch:
			isObject &&
			Array.isArray(radar.packs) &&
			radar.packs.length === expectedPairs.length &&
			actualPairs.every((pair, index) => pair === expectedPairs[index]),
	};
};

export const collectRadarPublishHealth = ({ entries = [], distDir, radarDir } = {}) => {
	if (!distDir) {
		throw new Error('collectRadarPublishHealth requires distDir');
	}
	const publicEntries = entries.filter((entry) => entry?.data?.status === 'human_reviewed');
	const publicSlugs = publicEntries.map((entry) => String(entry.data.slug ?? ''));
	const publicSlugSet = new Set(publicSlugs);

	const raw = radarDir === undefined
		? {
			rawFileCount: 0,
			duplicatePackIds: 0,
			duplicateSlugs: 0,
			unreviewedEntries: 0,
			integrityErrors: [],
		}
		: collectRadarRawFileIntegrity(radarDir);

	const radarDirOut = path.join(distDir, 'radar');
	const radarIndexFile = path.join(radarDirOut, 'index.html');
	const radarIndexExists = fs.existsSync(radarIndexFile);
	const radarIndexHtml = readTextIfExists(radarIndexFile);

	const detailDirs = fs.existsSync(radarDirOut)
		? fs.readdirSync(radarDirOut, { withFileTypes: true })
			.filter(
				(entry) =>
					entry.isDirectory() &&
					fs.existsSync(path.join(radarDirOut, entry.name, 'index.html'))
			)
			.map((entry) => entry.name)
			.sort()
		: [];
	const missingDetailSlugs = publicSlugs.filter(
		(slug) => !fs.existsSync(path.join(radarDirOut, slug, 'index.html'))
	);
	const detailPagesWithoutPagefindBody = publicSlugs.filter((slug) => {
		const htmlFile = path.join(radarDirOut, slug, 'index.html');
		return fs.existsSync(htmlFile) && !PAGE_FIND_BODY_RE.test(fs.readFileSync(htmlFile, 'utf8'));
	});
	const unexpectedDetailSlugs = detailDirs.filter((name) => !publicSlugSet.has(name));

	const radarRss = readRadarRssInfo(path.join(radarDirOut, 'rss.xml'));
	const enRadarExists = fs.existsSync(path.join(distDir, 'en', 'radar'));

	const radarPagefindDir = path.join(distDir, 'radar-pagefind');
	const radarPagefindDirExists = fs.existsSync(radarPagefindDir);
	const radarPagefindIndexedPages = readPagefindIndexedPages(
		path.join(radarPagefindDir, 'pagefind-entry.json')
	);
	const blogPagefindIndexedPages = readPagefindIndexedPages(
		path.join(distDir, 'pagefind', 'pagefind-entry.json')
	);
	const blogArticleRoutes = countBlogArticleRoutes(distDir);

	const blogRssFiles = [path.join(distDir, 'rss.xml'), path.join(distDir, 'en', 'rss.xml')];
	const blogRssRadarLinkCount = blogRssFiles.reduce((count, file) => {
		const content = readTextIfExists(file);
		return count + content.split('/radar/').length - 1;
	}, 0);

	const releaseRadar = readReleaseRadarFields(distDir, publicEntries.length, publicEntries);

	return {
		rawFileCount: raw.rawFileCount,
		duplicatePackIds: raw.duplicatePackIds,
		duplicateSlugs: raw.duplicateSlugs,
		unreviewedEntries: raw.unreviewedEntries,
		integrityErrors: raw.integrityErrors.length,
		integrityErrorDetails: raw.integrityErrors,
		rawFileCountMismatch: radarDir !== undefined && raw.rawFileCount !== publicEntries.length,
		publicEntries: publicEntries.length,
		radarIndexExists,
		radarIndexHasPagefindBody: PAGE_FIND_BODY_RE.test(radarIndexHtml),
		radarIndexHasEnLink: radarIndexHtml.includes('/en/radar'),
		radarDetailPageCount: detailDirs.length,
		missingDetailSlugs,
		detailPagesWithoutPagefindBody,
		unexpectedDetailSlugs,
		radarRssExists: radarRss.exists,
		radarRssItems: radarRss.items,
		radarRssChannelLinkOk: radarRss.channelLinkOk,
		enRadarExists,
		radarPagefindDirExists,
		radarPagefindIndexedPages,
		radarIndexReferencesRadarPagefind: radarIndexHtml.includes('/radar-pagefind/'),
		blogPagefindIndexedPages,
		blogArticleRoutes,
		blogRssRadarLinkCount,
		...releaseRadar,
	};
};

export const validateRadarPublishHealth = (metrics) => {
	const failures = [];
	const check = (condition, message) => {
		if (!condition) failures.push(message);
	};

	check(metrics.duplicatePackIds === 0, `duplicatePackIds=${metrics.duplicatePackIds} must be 0`);
	check(metrics.duplicateSlugs === 0, `duplicateSlugs=${metrics.duplicateSlugs} must be 0`);
	check(metrics.unreviewedEntries === 0, `unreviewedEntries=${metrics.unreviewedEntries} must be 0`);
	check(
		metrics.integrityErrors === 0,
		`integrityErrors=${metrics.integrityErrors} must be 0: ${(metrics.integrityErrorDetails ?? []).join('; ')}`
	);
	check(
		!metrics.rawFileCountMismatch,
		`rawFileCount=${metrics.rawFileCount} does not match public Radar entries=${metrics.publicEntries}`
	);

	check(metrics.radarIndexExists, 'missing dist/radar/index.html');
	check(
		metrics.radarIndexExists && !metrics.radarIndexHasPagefindBody,
		'dist/radar/index.html must not carry data-pagefind-body'
	);
	check(
		!metrics.radarIndexHasEnLink,
		'dist/radar/index.html must not reference /en/radar'
	);
	check(
		metrics.radarDetailPageCount === metrics.publicEntries,
		`radarDetailPageCount=${metrics.radarDetailPageCount} must equal public Radar entries=${metrics.publicEntries}`
	);
	check(
		metrics.missingDetailSlugs.length === 0,
		`missing radar detail HTML for slugs: ${metrics.missingDetailSlugs.join(', ')}`
	);
	check(
		metrics.detailPagesWithoutPagefindBody.length === 0,
		`radar detail pages missing data-pagefind-body: ${metrics.detailPagesWithoutPagefindBody.join(', ')}`
	);
	check(
		metrics.unexpectedDetailSlugs.length === 0,
		`unexpected radar detail pages built: ${metrics.unexpectedDetailSlugs.join(', ')}`
	);

	check(metrics.radarRssExists, 'missing dist/radar/rss.xml');
	check(
		metrics.radarRssExists && metrics.radarRssItems === metrics.publicEntries,
		`radar RSS <item> count=${metrics.radarRssItems} must equal public Radar entries=${metrics.publicEntries}`
	);
	check(
		metrics.radarRssExists && metrics.radarRssChannelLinkOk,
		'dist/radar/rss.xml channel <link> must point to /radar'
	);
	check(!metrics.enRadarExists, 'dist/en/radar must not exist');

	if (metrics.publicEntries > 0) {
		check(
			metrics.radarPagefindIndexedPages >= 0 &&
				metrics.radarPagefindIndexedPages === metrics.publicEntries,
			`radar-pagefind indexed pages=${metrics.radarPagefindIndexedPages} must equal public Radar entries=${metrics.publicEntries}`
		);
	} else {
		check(!metrics.radarPagefindDirExists, 'dist/radar-pagefind must not exist when Radar is empty');
		check(
			!metrics.radarIndexReferencesRadarPagefind,
			'empty dist/radar/index.html must not reference /radar-pagefind/'
		);
	}

	check(
		metrics.blogPagefindIndexedPages >= 0 &&
			metrics.blogPagefindIndexedPages === metrics.blogArticleRoutes,
		`blog pagefind indexed pages=${metrics.blogPagefindIndexedPages} must equal blog articleRoutes=${metrics.blogArticleRoutes}`
	);
	check(
		metrics.blogRssRadarLinkCount === 0,
		`blog RSS must not contain /radar/ links (found ${metrics.blogRssRadarLinkCount})`
	);

	check(metrics.releaseRadarPresent, 'sj-release.json is missing a valid radar summary object');
	check(
		metrics.releaseRadarDigestValid,
		'sj-release.json radar.content_digest must match ^sha256:[0-9a-f]{64}$'
	);
	check(
		metrics.releaseRadarEntriesMatch,
		`sj-release.json radar.content_entries must equal public Radar entries=${metrics.publicEntries}`
	);
	check(
		metrics.releaseRadarPacksMatch,
		'sj-release.json radar.packs (pack_id + slug) must exactly match the public Radar entries'
	);

	return failures;
};

export const runRadarPublishHealthCheck = ({ cwd = process.cwd() } = {}) => {
	const storePath = path.join(cwd, 'node_modules', '.astro', 'data-store.json');
	const distDir = path.join(cwd, 'dist');
	const radarDir = path.join(cwd, 'src', 'content', 'radar');
	const entries = getRadarEntriesFromStore(storePath);
	const metrics = collectRadarPublishHealth({ entries, distDir, radarDir });
	const failures = validateRadarPublishHealth(metrics);
	return { metrics, failures };
};
