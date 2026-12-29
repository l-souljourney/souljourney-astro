export type RadarPackType = 'weekly_digest' | 'topic_research' | 'daily_digest';

export type RadarTimeBasis = 'radar_observation' | 'manual_selection';

export type RadarPublishInputEntry = {
  id: string;
  data: {
    pack_id: string;
    slug: string;
    status: string;
    pack_type: RadarPackType;
    published_date: string;
    updated_date?: string;
    topics: readonly string[];
  };
};

export type RadarTopicSummaryItem = {
  topic: string;
  count: number;
};

export const RADAR_PACK_TYPE_LABELS: Record<RadarPackType, string> = {
  weekly_digest: '周报',
  topic_research: '专题研究',
  daily_digest: '日报',
};

export const RADAR_TIME_BASIS_LABELS: Record<RadarTimeBasis, string> = {
  radar_observation: '雷达观测窗',
  manual_selection: '人工选定',
};

export const getRadarPackTypeLabel = (packType: RadarPackType) =>
  RADAR_PACK_TYPE_LABELS[packType] ?? packType;

export const getRadarTimeBasisLabel = (timeBasis: RadarTimeBasis) =>
  RADAR_TIME_BASIS_LABELS[timeBasis] ?? timeBasis;

const compareRadarEntries = (
  left: RadarPublishInputEntry,
  right: RadarPublishInputEntry
) => {
  if (left.data.published_date !== right.data.published_date) {
    return left.data.published_date < right.data.published_date ? 1 : -1;
  }
  const leftUpdated = left.data.updated_date ?? left.data.published_date;
  const rightUpdated = right.data.updated_date ?? right.data.published_date;
  if (leftUpdated !== rightUpdated) {
    return leftUpdated < rightUpdated ? 1 : -1;
  }
  return left.data.pack_id.localeCompare(right.data.pack_id);
};

/**
 * `/radar` 独立公开集合：只允许 `human_reviewed` 的公开出版稿进入页面、RSS 与搜索。
 * 排序：published_date 降序 → updated_date（缺省同 published_date）降序 → pack_id 升序。
 */
export const getPublishedRadarEntries = <TEntry extends RadarPublishInputEntry>(
  entries: TEntry[]
): TEntry[] =>
  entries
    .filter((entry) => entry.data.status === 'human_reviewed')
    .sort(compareRadarEntries);

export const getRadarTopics = <TEntry extends RadarPublishInputEntry>(
  entries: TEntry[]
): string[] =>
  [...new Set(entries.flatMap((entry) => [...entry.data.topics]))].sort((a, b) =>
    a.localeCompare(b)
  );

export const getRadarTopicSummary = <TEntry extends RadarPublishInputEntry>(
  entries: TEntry[]
): RadarTopicSummaryItem[] => {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    for (const topic of entry.data.topics) {
      counts.set(topic, (counts.get(topic) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([topic, count]) => ({ topic, count }))
    .sort((left, right) => {
      if (left.count !== right.count) return right.count - left.count;
      return left.topic.localeCompare(right.topic);
    });
};
