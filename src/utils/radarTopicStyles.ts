export const RADAR_STANDARD_TOPICS = [
  'AI编码与Agent',
  '模型与推理',
  '独立开发与产品',
  '知识与记忆工具',
  '内容出海与视觉',
  '基础设施与安全',
  '宏观与投资',
  'AI与人文生活',
] as const;

export type RadarStandardTopic = (typeof RADAR_STANDARD_TOPICS)[number];

// 所有 Tailwind 类名完整静态写出，确保 JIT 全量扫描生成（本文件位于 tailwind content 范围内）。
const RADAR_TOPIC_PALETTE: Record<RadarStandardTopic, string> = {
  AI编码与Agent:
    'bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/60',
  模型与推理:
    'bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800/60',
  独立开发与产品:
    'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60',
  知识与记忆工具:
    'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/60',
  内容出海与视觉:
    'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/60',
  基础设施与安全:
    'bg-teal-50 text-teal-700 border-teal-200/80 dark:bg-teal-950/50 dark:text-teal-300 dark:border-teal-800/60',
  宏观与投资:
    'bg-amber-50 text-amber-800 border-amber-200/80 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60',
  AI与人文生活:
    'bg-orange-50 text-orange-700 border-orange-200/80 dark:bg-orange-950/50 dark:text-orange-300 dark:border-orange-800/60',
};

const RADAR_TOPIC_FALLBACK_PALETTE =
  'bg-zinc-50 text-zinc-700 border-zinc-200 dark:bg-zinc-800/60 dark:text-zinc-300 dark:border-zinc-700';

const getPalette = (topic: string): string =>
  Object.hasOwn(RADAR_TOPIC_PALETTE, topic)
    ? RADAR_TOPIC_PALETTE[topic as RadarStandardTopic]
    : RADAR_TOPIC_FALLBACK_PALETTE;

const BADGE_SHAPE =
  'inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium leading-5';

const FILTER_ACTIVE =
  'aria-pressed:bg-zinc-900 aria-pressed:text-white aria-pressed:border-zinc-900 aria-pressed:shadow-sm dark:aria-pressed:bg-white dark:aria-pressed:text-zinc-900 dark:aria-pressed:border-white';

export const getRadarTopicBadgeClass = (topic: string): string =>
  `${BADGE_SHAPE} ${getPalette(topic)}`;

export const getRadarTopicFilterClass = (topic: string): string =>
  `${BADGE_SHAPE} cursor-pointer transition-all hover:brightness-95 dark:hover:brightness-125 ${FILTER_ACTIVE} ${getPalette(topic)}`;

export const getRadarInlineTopicClass = (topic: string): string =>
  `radar-inline-topic ${BADGE_SHAPE} font-sans no-underline before:content-none after:content-none ${getPalette(topic)}`;
