import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createIndex } from "pagefind";
import sirv from "sirv";

// /radar 独立第二索引：只扫描详情页 `radar/<slug>/index.html`，不含列表页
// `radar/index.html`。必须与博客索引的 PAGEFIND_ARTICLE_GLOBS 保持隔离。
export const PAGEFIND_RADAR_GLOBS = ["radar/*/index.html"];

const hasRadarDetailPages = async (outDir) => {
  const radarDir = path.join(outDir, "radar");
  if (!existsSync(radarDir)) return false;
  const entries = await readdir(radarDir, { withFileTypes: true });
  return entries.some(
    (entry) =>
      entry.isDirectory() &&
      existsSync(path.join(radarDir, entry.name, "index.html")),
  );
};

export default function pagefindRadarOnly({ indexConfig } = {}) {
  let clientDir;

  return {
    name: "pagefind-radar-only",
    hooks: {
      "astro:config:setup": ({ config, logger }) => {
        if (config.output === "server") {
          logger.warn(
            "Output type `server` does not produce static *.html pages in its output and thus will not work with radar-only Pagefind integration.",
          );
        }
        if (config.adapter) {
          clientDir = fileURLToPath(config.build.client);
        }
      },
      "astro:server:setup": ({ server, logger }) => {
        const outDir = clientDir ?? path.join(server.config.root, server.config.build.outDir);
        logger.debug(`Serving radar pagefind from ${outDir}`);
        const serve = sirv(outDir, {
          dev: true,
          etag: true,
        });
        server.middlewares.use((req, res, next) => {
          if (req.url?.startsWith("/radar-pagefind/")) {
            serve(req, res, next);
          } else {
            next();
          }
        });
      },
      "astro:build:done": async ({ dir, logger }) => {
        const outDir = fileURLToPath(dir);
        const outputPath = path.join(outDir, "radar-pagefind");

        if (!(await hasRadarDetailPages(outDir))) {
          logger.info("Radar Pagefind skipped: no radar/*/index.html pages found");
          return;
        }

        const { index, errors: createErrors } = await createIndex(indexConfig);
        if (!index) {
          logger.error("Radar Pagefind failed to create index");
          createErrors.forEach((error) => logger.error(error));
          throw new Error(
            `Radar Pagefind failed to create index: ${createErrors.join("; ") || "unknown error"}`,
          );
        }

        let scannedFiles = 0;
        for (const glob of PAGEFIND_RADAR_GLOBS) {
          const { page_count, errors } = await index.addDirectory({ path: outDir, glob });
          if (errors.length) {
            logger.error(`Radar Pagefind failed to index files for glob ${glob}`);
            errors.forEach((error) => logger.error(error));
            throw new Error(
              `Radar Pagefind failed to index files for glob ${glob}: ${errors.join("; ")}`,
            );
          }
          scannedFiles += page_count;
        }

        logger.info(`Radar Pagefind scanned ${scannedFiles} files across radar globs`);

        const { outputPath: writtenPath, errors: writeErrors } = await index.writeFiles({
          outputPath,
        });
        if (writeErrors.length) {
          logger.error("Radar Pagefind failed to write index");
          writeErrors.forEach((error) => logger.error(error));
          throw new Error(
            `Radar Pagefind failed to write index: ${writeErrors.join("; ")}`,
          );
        }

        const entryPath = path.join(writtenPath, "pagefind-entry.json");
        const entry = JSON.parse(await readFile(entryPath, "utf8"));
        const indexedPages = Object.values(entry.languages ?? {}).reduce(
          (sum, language) => sum + (language?.page_count ?? 0),
          0,
        );
        logger.info(
          `Radar Pagefind indexed ${indexedPages} pages (pages without data-pagefind-body are skipped)`,
        );
        logger.info(`Radar Pagefind wrote index to ${writtenPath}`);
      },
    },
  };
}
