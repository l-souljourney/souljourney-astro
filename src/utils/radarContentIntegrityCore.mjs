import fs from 'node:fs';
import path from 'node:path';

// 纯 JS 实现供裸 Node（含 Makers .nvmrc 22.17.1）与 tsx 单测共同复用；
// 对外强类型入口见 ./radarContentIntegrity.ts。

const KEY_LINE_RE = /^([A-Za-z_][A-Za-z0-9_]*):(?:[ \t]+([\s\S]*))?$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PACK_ID_RE = /^rp-\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CALENDAR_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PACK_TYPES = new Set(['weekly_digest', 'topic_research', 'daily_digest']);
const TIME_BASES = new Set(['radar_observation', 'manual_selection']);

const TOP_REQUIRED_KEYS = [
  'schema_version',
  'pack_id',
  'slug',
  'pack_type',
  'title',
  'summary',
  'published_date',
  'topics',
  'window',
  'profile_versions',
  'discovery_profile_versions',
  'item_counts',
  'status',
];
const TOP_OPTIONAL_KEYS = ['updated_date', 'revision_note'];

const isSeqLine = (text) => text === '-' || text.startsWith('- ');

const parseScalar = (rawText, lineNo) => {
  const text = rawText.trim();
  if (!text) {
    throw new Error(`empty scalar at YAML line ${lineNo}`);
  }
  if (text.startsWith('"')) {
    try {
      const value = JSON.parse(text);
      if (typeof value !== 'string') throw new Error('not a string');
      return value;
    } catch {
      throw new Error(`invalid double-quoted string at YAML line ${lineNo}`);
    }
  }
  if (text.startsWith("'")) {
    if (text.length < 2 || !text.endsWith("'")) {
      throw new Error(`invalid single-quoted string at YAML line ${lineNo}`);
    }
    const inner = text.slice(1, -1);
    if (inner.replace(/''/g, '').includes("'")) {
      throw new Error(`unescaped quote in single-quoted string at YAML line ${lineNo}`);
    }
    return inner.replace(/''/g, "'");
  }
  if (text.startsWith('[') || text.endsWith(']')) {
    if (/^\[\s*\]$/.test(text)) return [];
    throw new Error(`only empty inline array [] is supported at YAML line ${lineNo}; use block "- " items`);
  }
  if (text.startsWith('{') || text.endsWith('}')) {
    throw new Error(`inline mappings are not supported at YAML line ${lineNo}`);
  }
  if (/^[|>&*!%@]/.test(text)) {
    throw new Error(`unsupported YAML scalar feature at YAML line ${lineNo}: ${text}`);
  }
  if (/^[+-]?\d+$/.test(text)) {
    const value = Number(text);
    if (!Number.isSafeInteger(value)) {
      throw new Error(`integer scalar out of safe range at YAML line ${lineNo}`);
    }
    return value;
  }
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (text === 'null' || text === '~') return null;
  if (text.includes(': ')) {
    throw new Error(`plain scalar contains ": " and must be quoted at YAML line ${lineNo}`);
  }
  return text;
};

const toLines = (yamlText) => {
  const rawLines = String(yamlText ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const lines = [];
  rawLines.forEach((raw, index) => {
    const lineNo = index + 1;
    const leading = raw.match(/^[ \t]*/)?.[0] ?? '';
    if (leading.includes('\t')) {
      throw new Error(`tab indentation is not allowed at YAML line ${lineNo}`);
    }
    const text = raw.trim();
    if (!text || text.startsWith('#')) return;
    lines.push({ lineNo, indent: leading.length, text });
  });
  return lines;
};

const parseSequence = (lines, startPos, indent) => {
  const value = [];
  let pos = startPos;
  while (pos < lines.length) {
    const line = lines[pos];
    if (line.indent < indent) break;
    if (line.indent > indent) {
      throw new Error(`unexpected indentation in sequence at YAML line ${line.lineNo}`);
    }
    if (!isSeqLine(line.text)) break;
    const itemText = line.text.slice(1).trim();
    if (!itemText) {
      throw new Error(`nested/empty sequence item is not supported at YAML line ${line.lineNo}`);
    }
    if (KEY_LINE_RE.test(itemText)) {
      throw new Error(`mapping sequence items are not supported at YAML line ${line.lineNo}`);
    }
    value.push(parseScalar(itemText, line.lineNo));
    pos += 1;
  }
  return { value, next: pos };
};

const parseMapping = (lines, startPos, indent, depth) => {
  const value = {};
  const seenKeys = new Set();
  let pos = startPos;

  while (pos < lines.length) {
    const line = lines[pos];
    if (line.indent < indent) break;
    if (line.indent > indent) {
      throw new Error(`unexpected indentation at YAML line ${line.lineNo}`);
    }
    if (isSeqLine(line.text)) break;

    const match = KEY_LINE_RE.exec(line.text);
    if (!match) {
      throw new Error(`invalid mapping entry at YAML line ${line.lineNo}: ${line.text}`);
    }
    const key = match[1];
    if (seenKeys.has(key)) {
      throw new Error(`duplicate YAML key "${key}" at YAML line ${line.lineNo}`);
    }
    seenKeys.add(key);
    const rawValue = (match[2] ?? '').trim();
    pos += 1;

    if (rawValue !== '') {
      value[key] = parseScalar(rawValue, line.lineNo);
      continue;
    }

    const next = lines[pos];
    if (!next || next.indent < indent) {
      value[key] = null;
    } else if (isSeqLine(next.text)) {
      const seq = parseSequence(lines, pos, next.indent);
      value[key] = seq.value;
      pos = seq.next;
    } else if (next.indent > indent) {
      if (depth >= 1) {
        throw new Error(`nested mappings deeper than one level are not supported (key "${key}")`);
      }
      const sub = parseMapping(lines, pos, next.indent, depth + 1);
      value[key] = sub.value;
      pos = sub.next;
    } else {
      value[key] = null;
    }
  }

  return { value, next: pos };
};

export const parseRadarFrontmatter = (yamlText) => {
  const lines = toLines(yamlText);
  if (lines.length === 0) return {};
  if (lines[0].indent !== 0) {
    throw new Error(`top-level frontmatter keys must not be indented (YAML line ${lines[0].lineNo})`);
  }
  const parsed = parseMapping(lines, 0, 0, 0);
  if (parsed.next !== lines.length) {
    throw new Error(`unconsumed YAML content near line ${lines[parsed.next].lineNo}`);
  }
  return parsed.value;
};

const extractFrontmatter = (raw) => {
  const normalized = String(raw ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  if (lines[0]?.trim() !== '---') {
    throw new Error('missing opening frontmatter delimiter "---"');
  }
  const closeIndex = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (closeIndex === -1) {
    throw new Error('missing closing frontmatter delimiter "---"');
  }
  return {
    yamlText: lines.slice(1, closeIndex).join('\n'),
    body: lines.slice(closeIndex + 1).join('\n'),
  };
};

const isPlainObject = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;

const isValidCalendarDate = (value) => {
  if (typeof value !== 'string' || !CALENDAR_DATE_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
};

const isStringArray = (value) =>
  Array.isArray(value) && value.every((item) => isNonEmptyString(item));

const validateKeySet = (obj, requiredKeys, optionalKeys, label, errors) => {
  if (!isPlainObject(obj)) {
    errors.push(`${label} must be a mapping`);
    return false;
  }
  const allowed = new Set([...requiredKeys, ...optionalKeys]);
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      errors.push(`unknown ${label} key "${key}"${key === 'items' ? ' (raw items[] are forbidden)' : ''}`);
    }
  }
  for (const key of requiredKeys) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) {
      errors.push(`missing required ${label} field "${key}"`);
    }
  }
  return true;
};

const validateFrontmatterData = (data) => {
  const errors = [];
  if (!validateKeySet(data, TOP_REQUIRED_KEYS, TOP_OPTIONAL_KEYS, 'frontmatter', errors)) {
    return errors;
  }

  if (data.schema_version !== 1) errors.push('schema_version must be literal 1');
  if (typeof data.pack_id !== 'string' || !PACK_ID_RE.test(data.pack_id)) {
    errors.push('pack_id does not match /^rp-\\d{4}-\\d{2}-\\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/');
  }
  if (typeof data.slug !== 'string' || !SLUG_RE.test(data.slug)) {
    errors.push('slug does not match /^[a-z0-9]+(?:-[a-z0-9]+)*$/');
  }
  if (!PACK_TYPES.has(data.pack_type)) {
    errors.push('pack_type must be weekly_digest, topic_research, or daily_digest');
  }
  if (!isNonEmptyString(data.title)) errors.push('title must be a non-empty string');
  if (!isNonEmptyString(data.summary)) errors.push('summary must be a non-empty string');
  if (!isValidCalendarDate(data.published_date)) {
    errors.push('published_date must be a valid YYYY-MM-DD calendar date');
  }
  if (data.updated_date !== undefined) {
    if (!isValidCalendarDate(data.updated_date)) {
      errors.push('updated_date must be a valid YYYY-MM-DD calendar date');
    } else if (isValidCalendarDate(data.published_date) && data.updated_date < data.published_date) {
      errors.push('updated_date must be on or after published_date');
    }
  }
  if (data.revision_note !== undefined && !isNonEmptyString(data.revision_note)) {
    errors.push('revision_note must be a non-empty string when present');
  }
  for (const key of ['topics', 'profile_versions', 'discovery_profile_versions']) {
    if (!isStringArray(data[key])) {
      errors.push(`${key} must be an array of non-empty strings`);
    }
  }

  if (validateKeySet(data.window, ['start', 'end', 'time_basis'], [], 'window', errors)) {
    if (!isNonEmptyString(data.window.start)) errors.push('window.start must be a non-empty string');
    if (!isNonEmptyString(data.window.end)) errors.push('window.end must be a non-empty string');
    if (!TIME_BASES.has(data.window.time_basis)) {
      errors.push('window.time_basis must be radar_observation or manual_selection');
    }
  }

  if (
    validateKeySet(
      data.item_counts,
      ['event_groups', 'projects', 'products'],
      [],
      'item_counts',
      errors
    )
  ) {
    for (const key of ['event_groups', 'projects', 'products']) {
      const value = data.item_counts[key];
      if (!Number.isInteger(value) || value < 0) {
        errors.push(`item_counts.${key} must be a non-negative integer`);
      }
    }
  }

  if (data.status !== 'human_reviewed') {
    errors.push('status must be "human_reviewed"');
  }
  return errors;
};

// 与 ./contentIntegrity.ts 中 hasDuplicateFrontmatterAtBodyStart 同规则的默认实现，
// 供裸 Node 门禁直接调用；.ts 入口会显式注入仓库原函数。
const PRIMARY_FRONTMATTER_RE = /^---\s*\n[\s\S]*?\n---\s*\n?/;
const LEADING_FRONTMATTER_RE = /^---\s*\n[\s\S]{0,2000}\n---\s*(?:\n|$)/;
const LEADING_KEY_CLUSTER_RE = /^title:\s.+\n[\s\S]{0,400}?date:\s.+\n[\s\S]{0,400}?categories:\s.+/i;
const defaultDuplicateFrontmatterCheck = (raw) => {
  const source = String(raw || '');
  if (!source.trim()) return false;
  const withoutPrimary = source.replace(PRIMARY_FRONTMATTER_RE, '');
  const bodyHead = withoutPrimary.trimStart().slice(0, 2200);
  if (!bodyHead) return false;
  return LEADING_FRONTMATTER_RE.test(bodyHead) || LEADING_KEY_CLUSTER_RE.test(bodyHead);
};

const validateBodySafety = (raw, body, checkDuplicateFrontmatter, errors) => {
  if (checkDuplicateFrontmatter(raw)) {
    errors.push('duplicated frontmatter detected at body start');
  }
  if (body.trimStart().startsWith('# ')) {
    errors.push('body must not start with a duplicate H1 ("# ")');
  }

  const tagMatch = body.match(/<\s*\/?\s*(script|iframe|object|embed)\b/i);
  if (tagMatch) {
    errors.push(`unsafe HTML tag <${tagMatch[1].toLowerCase()}> is not allowed in body`);
  }
  if (/[\s/]on[a-z]+\s*=/i.test(body)) {
    errors.push('inline event handler attribute (on*=) is not allowed in body');
  }
  const scriptProto = body.match(/(javascript|vbscript)\s*:/i);
  if (scriptProto) {
    errors.push(`unsafe link protocol "${scriptProto[1].toLowerCase()}:" is not allowed in body`);
  }
  if (/\]\(\s*data\s*:|(?:href|src)\s*=\s*["']?\s*data\s*:|data:text\/html/i.test(body)) {
    errors.push('unsafe link protocol "data:" is not allowed in body');
  }

  if (/source_id["'`\s]*:[\s"'`]*aihot\b/i.test(raw)) {
    errors.push('AIHOT source marker leak detected (source_id: aihot)');
  }
  if (/evidence_grade["'`\s]*:[\s"'`]*upstream_aggregate\b/i.test(raw)) {
    errors.push('upstream aggregate evidence marker leak detected (evidence_grade: upstream_aggregate)');
  }
};

export const validateRadarRawContent = (
  raw,
  checkDuplicateFrontmatter = defaultDuplicateFrontmatterCheck
) => {
  let yamlText;
  let body;
  let data;
  try {
    ({ yamlText, body } = extractFrontmatter(raw));
    data = parseRadarFrontmatter(yamlText);
  } catch (error) {
    return {
      ok: false,
      errors: [error instanceof Error ? error.message : String(error)],
      data: undefined,
      body: undefined,
    };
  }

  const errors = validateFrontmatterData(data);
  validateBodySafety(String(raw ?? ''), body, checkDuplicateFrontmatter, errors);
  return { ok: errors.length === 0, errors, data, body };
};

const walkMarkdownFiles = (baseDir) => {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        files.push(fullPath);
      }
    }
  };
  walk(baseDir);
  return files.sort();
};

const countDuplicates = (values) => values.length - new Set(values).size;

const emptyReport = () => ({
  rawFileCount: 0,
  duplicatePackIds: 0,
  duplicateSlugs: 0,
  unreviewedEntries: 0,
  integrityErrors: [],
  files: [],
});

export const collectRadarRawFileIntegrity = (
  radarDir,
  checkDuplicateFrontmatter = defaultDuplicateFrontmatterCheck
) => {
  if (!radarDir || !fs.existsSync(radarDir)) return emptyReport();
  if (!fs.statSync(radarDir).isDirectory()) {
    const report = emptyReport();
    report.integrityErrors = [`radar content path is not a directory: ${radarDir}`];
    return report;
  }

  const markdownFiles = walkMarkdownFiles(radarDir);
  const files = markdownFiles.map((filePath) => {
    const relativePath = path.relative(radarDir, filePath);
    const result = validateRadarRawContent(
      fs.readFileSync(filePath, 'utf8'),
      checkDuplicateFrontmatter
    );
    return { filePath, relativePath, ...result };
  });

  const packIds = files
    .map((file) => file.data?.pack_id)
    .filter((value) => typeof value === 'string' && value !== '');
  const slugs = files
    .map((file) => file.data?.slug)
    .filter((value) => typeof value === 'string' && value !== '');

  return {
    rawFileCount: files.length,
    duplicatePackIds: countDuplicates(packIds),
    duplicateSlugs: countDuplicates(slugs),
    unreviewedEntries: files.filter((file) => file.data && file.data.status !== 'human_reviewed')
      .length,
    integrityErrors: files.flatMap((file) =>
      file.errors.map((message) => `${file.relativePath}: ${message}`)
    ),
    files,
  };
};
