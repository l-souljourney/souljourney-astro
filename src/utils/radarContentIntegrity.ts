import { hasDuplicateFrontmatterAtBodyStart } from './contentIntegrity';
import {
  parseRadarFrontmatter as parseRadarFrontmatterCore,
  validateRadarRawContent as validateRadarRawContentCore,
  collectRadarRawFileIntegrity as collectRadarRawFileIntegrityCore,
} from './radarContentIntegrityCore.mjs';

export type RadarFrontmatterData = Record<string, unknown>;

export type RadarRawContentValidation = {
  ok: boolean;
  errors: string[];
  data?: RadarFrontmatterData;
  body?: string;
};

export type RadarRawFileReport = {
  filePath: string;
  relativePath: string;
  ok: boolean;
  errors: string[];
  data?: RadarFrontmatterData;
  body?: string;
};

export type RadarRawIntegrityReport = {
  rawFileCount: number;
  duplicatePackIds: number;
  duplicateSlugs: number;
  unreviewedEntries: number;
  integrityErrors: string[];
  files: RadarRawFileReport[];
};

/**
 * S1 公开出版稿 frontmatter 固定 YAML 子集解析器。
 * 支持标量、单/双引号字符串、空数组 []、块级 "- " 数组与一级嵌套映射，显式拒绝重复键。
 */
export const parseRadarFrontmatter = (yamlText: string): RadarFrontmatterData =>
  parseRadarFrontmatterCore(yamlText) as RadarFrontmatterData;

export const validateRadarRawContent = (raw: string): RadarRawContentValidation =>
  validateRadarRawContentCore(raw, hasDuplicateFrontmatterAtBodyStart);

/**
 * 直接递归扫描 radarDir 下所有 .md 原始文件（不经过 getCollection，避免 glob loader 静默覆盖同 ID）。
 * 目录不存在或为空时返回全零空结果；跨文件校验 pack_id / slug 1:1 唯一性。
 */
export const collectRadarRawFileIntegrity = (radarDir: string): RadarRawIntegrityReport =>
  collectRadarRawFileIntegrityCore(radarDir, hasDuplicateFrontmatterAtBodyStart);
