import { getRssString } from '@astrojs/rss';
import { getCollection } from 'astro:content';
import SITE_CONFIG from '@/config';
import { getPublishedRadarEntries } from '@/utils/radarPublishSet';

const RADAR_TITLE = `${SITE_CONFIG.Title} · 雷达`;
const RADAR_DESCRIPTION =
	'独立情报档案：按固定观测窗整理的人工审核公开条目，不混入博客文章与博客 RSS。';

// public/rss.xsl 使用 disable-output-escaping="yes" 渲染标题与描述，
// 因此 feed 文本必须是纯文本：剥离标签与脚本，再移除残留尖括号并压缩空白。
const sanitizeFeedText = (value: string) =>
	value
		.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
		.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
		.replace(/<[^>]*>/g, ' ')
		.replace(/[<>]/g, ' ')
		.replace(/[\u0000-\u001F\u007F]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();

export async function GET(context: any) {
	const allEntries = await getCollection('radar');
	const entries = getPublishedRadarEntries(allEntries);
	const site = context.site;
	const radarLink = new URL('/radar', site).href.replace(/\/+$/, '');

	const res = await getRssString({
		title: sanitizeFeedText(RADAR_TITLE),
		description: sanitizeFeedText(RADAR_DESCRIPTION),
		site,
		trailingSlash: false,
		customData: `<link>${radarLink}</link>`,
		items: entries.map((entry) => ({
			title: sanitizeFeedText(entry.data.title),
			description: sanitizeFeedText(entry.data.summary),
			pubDate: new Date(
				`${entry.data.updated_date || entry.data.published_date}T00:00:00.000Z`
			),
			link: `/radar/${entry.data.slug}`,
		})),
	});

	// 与站点其余 RSS 一致，附带 XSL 样式表并去掉自闭合 link。
	const xmlHead = '<?xml version="1.0" encoding="UTF-8"?>';
	const xmlMain = res
		.replace(xmlHead, `${xmlHead}<?xml-stylesheet type="text/xsl" href="/rss.xsl" ?>`)
		.replace(/\/<\/link>/g, '</link>');
	return new Response(xmlMain, { headers: { 'Content-Type': 'application/xml' } });
}
