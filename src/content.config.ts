import { glob } from 'astro/loaders';
import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';

const canonicalCategories = [
	'investment',
	'ai-era',
	'zhejiang-business',
	'philosophy',
	'life',
] as const;

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const calendarDatePattern = /^\d{4}-\d{2}-\d{2}$/;
const radarPackIdPattern = /^rp-\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/;

const isValidCalendarDate = (value: string) => {
	if (!calendarDatePattern.test(value)) return false;
	const [year, month, day] = value.split('-').map(Number);
	const date = new Date(Date.UTC(year, month - 1, day));
	return (
		date.getUTCFullYear() === year &&
		date.getUTCMonth() === month - 1 &&
		date.getUTCDate() === day
	);
};

// Astro 的 Markdown frontmatter 经 js-yaml 解析，YAML 中未加引号的日期/时间戳会在
// 进入 schema 前变成 Date。这里将其按 UTC 规范化回字符串（YYYY-MM-DD 或 ISO），
// 再执行严格的字符串/日历日校验；不使用 z.coerce.date()，避免本地时区漂移。
const normalizeYamlDateScalar = (value: unknown) => {
	if (value instanceof Date) {
		if (Number.isNaN(value.getTime())) return value;
		const iso = value.toISOString();
		return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso;
	}
	return value;
};

const calendarDateString = z.preprocess(
	normalizeYamlDateScalar,
	z.string().refine(isValidCalendarDate, {
		message: 'Expected a valid YYYY-MM-DD calendar date',
	})
);

const nonEmptyDateString = z.preprocess(
	(value) => {
		if (value instanceof Date && !Number.isNaN(value.getTime())) {
			return value.toISOString();
		}
		return value;
	},
	z.string().min(1)
);

const blog = defineCollection({
	// Load Markdown files in the `src/content/blog/` directory.
	loader: glob({
		base: './src/content/blog',
		pattern: '**/*.md',
		// Use language + source_id + slug as a stable unique ID for bilingual entries.
		generateId: ({ entry, data }) => {
			const lang = String(data.lang ?? 'unknown');
			const sourceId = String(data.source_id ?? entry);
			const slug = String(data.slug ?? entry);
			return `${lang}::${sourceId}::${slug}`;
		},
	}),
	// Type-check frontmatter using a schema
	schema: z.object({
		title: z.string(),
		date: z.coerce.date(),
		updated: z.coerce.date().optional(),
		categories: z.enum(canonicalCategories),
		slug: z.string().regex(slugPattern),
		source_id: z.string().min(1),
		tags: z.array(z.string()).optional(),
		description: z.string().optional(),
		cover: z.string().optional(),
		recommend: z.boolean().optional(),
		hide: z.boolean().optional(),
		top: z.boolean().optional(),
		lang: z.enum(['zh', 'en']),
		author: z.string().optional(),
		word_count: z.number().int().nonnegative().optional(),
		reading_time: z.number().nonnegative().optional(),
		target: z.string().optional(),
		article_type: z.string().optional(),
		render_profile: z.string().optional(),
		cover_image_url: z.string().optional(),
	}),
});

// 注意：上面的 date 归一化会把所有 UTC 零点 Date 都归一成 YYYY-MM-DD；
// published_date 在 YAML 中若写成完整时间戳且恰为零点，会被 js-yaml 抹去词法差异。
const radar = defineCollection({
	loader: glob({
		base: './src/content/radar',
		pattern: '**/*.md',
		generateId: ({ entry, data }) => String(data.pack_id ?? entry),
	}),
	schema: z
		.object({
			schema_version: z.literal(1),
			pack_id: z.string().regex(radarPackIdPattern),
			slug: z.string().regex(slugPattern),
			pack_type: z.enum(['weekly_digest', 'topic_research', 'daily_digest']),
			title: z.string().min(1),
			summary: z.string().min(1),
			published_date: calendarDateString,
			updated_date: calendarDateString.optional(),
			revision_note: z.string().min(1).optional(),
			topics: z.array(z.string().min(1)),
			window: z
				.object({
					start: nonEmptyDateString,
					end: nonEmptyDateString,
					time_basis: z.enum(['radar_observation', 'manual_selection']),
				})
				.strict(),
			profile_versions: z.array(z.string().min(1)),
			discovery_profile_versions: z.array(z.string().min(1)),
			item_counts: z
				.object({
					event_groups: z.number().int().nonnegative(),
					projects: z.number().int().nonnegative(),
					products: z.number().int().nonnegative(),
				})
				.strict(),
			status: z.literal('human_reviewed'),
		})
		.strict()
		.refine(
			(data) => !data.updated_date || data.updated_date >= data.published_date,
			{
				message: 'updated_date must be on or after published_date',
				path: ['updated_date'],
			}
		),
});

export const collections = { blog, radar };
