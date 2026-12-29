import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

export const RELEASE_MANIFEST_PATH = '/.well-known/sj-release.json';
export const RELEASE_MANIFEST_SCHEMA = 1;

export type ReleaseContentEntry = {
  id: string;
  digest?: number | string;
};

export type ReleaseCommitSource = 'env' | 'git' | 'unknown';

export type ReleaseRadarEntry = {
  pack_id: string;
  slug: string;
  published_date: string;
  updated_date?: string;
  digest?: number | string;
};

export type ReleaseRadarManifest = {
  content_digest: string;
  content_entries: number;
  packs: Array<{
    pack_id: string;
    slug: string;
    published_date: string;
    updated_date?: string;
    digest: string;
  }>;
};

export type ReleaseManifest = {
  schema: number;
  source: string;
  commit: string;
  commit_source: ReleaseCommitSource;
  built_at: string;
  content_digest: string;
  content_entries: number;
  radar?: ReleaseRadarManifest;
};

const sha256 = (input: string) => `sha256:${createHash('sha256').update(input).digest('hex')}`;

/**
 * 对已发布内容集合求稳定摘要。
 * 只依赖内容条目本身（id + Astro content digest），不依赖渲染产物——
 * 封面随机化会让 HTML 每次构建不同，字节哈希不可用。
 */
export const computeContentDigest = (entries: ReleaseContentEntry[]) =>
  sha256(
    [...entries]
      .map((entry) => `${entry.id}\t${entry.digest ?? ''}`)
      .sort()
      .join('\n')
  );

const compareRadarPackId = (left: ReleaseRadarEntry, right: ReleaseRadarEntry) => {
  if (left.pack_id !== right.pack_id) return left.pack_id < right.pack_id ? -1 : 1;
  if (left.slug !== right.slug) return left.slug < right.slug ? -1 : 1;
  return 0;
};

const normalizeRadarPack = (entry: ReleaseRadarEntry) => ({
  pack_id: entry.pack_id,
  slug: entry.slug,
  published_date: entry.published_date,
  ...(entry.updated_date !== undefined ? { updated_date: entry.updated_date } : {}),
  digest: entry.digest === undefined || entry.digest === null ? '' : String(entry.digest),
});

/**
 * Radar 独立内容摘要：按 pack_id 排序后只覆盖公开身份字段，与博客 content_digest 解耦。
 */
export const computeRadarContentDigest = (entries: ReleaseRadarEntry[]) =>
  sha256(
    entries
      .map((entry) =>
        JSON.stringify([
          entry.pack_id,
          entry.slug,
          entry.published_date,
          entry.updated_date ?? null,
          entry.digest === undefined || entry.digest === null ? '' : String(entry.digest),
        ])
      )
      .sort()
      .join('\n')
  );

export const buildRadarReleaseSummary = (entries: ReleaseRadarEntry[]): ReleaseRadarManifest => ({
  content_digest: computeRadarContentDigest(entries),
  content_entries: entries.length,
  packs: [...entries].sort(compareRadarPackId).map(normalizeRadarPack),
});

/**
 * 解析构建提交。构建环境不保证有 CI 变量或 git 元数据，
 * 降级时如实标注来源，不伪造提交号。
 */
export const resolveCommit = (
  env: Record<string, string | undefined> = process.env,
  cwd: string = process.cwd()
): { commit: string; commitSource: ReleaseCommitSource } => {
  const fromEnv = (env.GITHUB_SHA ?? env.CI_COMMIT_SHA ?? '').trim();
  if (fromEnv) {
    return { commit: fromEnv.slice(0, 40), commitSource: 'env' };
  }

  try {
    const fromGit = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (fromGit) {
      return { commit: fromGit.slice(0, 40), commitSource: 'git' };
    }
  } catch {
    // 落到下面的 unknown 分支；由 commit_source 显式记录降级。
  }

  return { commit: 'unknown', commitSource: 'unknown' };
};

export const buildReleaseManifest = ({
  source,
  entries,
  builtAt = new Date().toISOString(),
  env = process.env,
  cwd = process.cwd(),
  radarEntries,
}: {
  source: string;
  entries: ReleaseContentEntry[];
  builtAt?: string;
  env?: Record<string, string | undefined>;
  cwd?: string;
  radarEntries?: ReleaseRadarEntry[];
}): ReleaseManifest => {
  const { commit, commitSource } = resolveCommit(env, cwd);

  const manifest: ReleaseManifest = {
    schema: RELEASE_MANIFEST_SCHEMA,
    source,
    commit,
    commit_source: commitSource,
    built_at: builtAt,
    content_digest: computeContentDigest(entries),
    content_entries: entries.length,
  };

  if (radarEntries !== undefined) {
    manifest.radar = buildRadarReleaseSummary(radarEntries);
  }

  return manifest;
};
