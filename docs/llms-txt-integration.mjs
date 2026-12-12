import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const SECTION_ORDER = [
  { dir: "getting-started", heading: "Getting Started" },
  { dir: "architecture", heading: "Architecture" },
  { dir: "reference", heading: "Module Overviews" },
  { dir: "guides", heading: "Guides & Examples" },
];

function parseFrontmatter(raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { title: "", description: "", body: raw };
  const fm = match[1];
  const body = match[2];
  const get = (key) => {
    const m = fm.match(new RegExp(`^${key}:\\s*(.+)$`, "m"));
    if (!m) return "";
    return m[1].trim().replace(/^["']|["']$/g, "");
  };
  return { title: get("title"), description: get("description"), body };
}

function cleanMdxBody(body) {
  return body
    .replace(/^import\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/<\/?(?:Tabs|FileTree|CardGrid|Card|LinkCard|Aside)[^>]*>/g, "")
    .replace(/<TabItem\s+label=["']([^"']+)["'][^>]*>/g, "\n**$1**\n")
    .replace(/<\/TabItem>/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function collectSectionDocs(docsRoot, sectionDir, baseUrl) {
  const fullDir = join(docsRoot, sectionDir);
  let entries = [];
  try {
    entries = readdirSync(fullDir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isFile() && /\.(md|mdx)$/.test(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((entry) => {
      const filePath = join(fullDir, entry.name);
      const raw = readFileSync(filePath, "utf8");
      const { title, description, body } = parseFrontmatter(raw);
      const slug = relative(docsRoot, filePath).replace(/\.(md|mdx)$/, "");
      const url = `${baseUrl}/${slug}/`;
      return {
        title: title || slug,
        description,
        url,
        slug,
        body: cleanMdxBody(body),
      };
    });
}

export default function llmsTxtIntegration({ siteUrl, basePath, title, description }) {
  const baseUrl = `${siteUrl.replace(/\/$/, "")}${basePath.replace(/\/$/, "")}`;

  return {
    name: "effecord-llms-txt",
    hooks: {
      "astro:build:done": ({ dir }) => {
        const outDir = fileURLToPath(dir);
        const docsRoot = fileURLToPath(new URL("./src/content/docs", import.meta.url));

        const sections = SECTION_ORDER.map((section) => ({
          heading: section.heading,
          docs: collectSectionDocs(docsRoot, section.dir, baseUrl),
        })).filter((section) => section.docs.length > 0);

        const indexLines = [
          `# ${title}`,
          "",
          `> ${description}`,
          "",
          `- [Full Documentation (llms-full.txt)](${baseUrl}/llms-full.txt): Complete guides, architecture docs, and module overviews in a single Markdown file.`,
          `- [API Reference](${baseUrl}/api/readme/): Generated TypeDoc reference for every Effecord export.`,
          `- Agent Skill install: \`bunx skills add Darkiee12/effecord\``,
          "",
        ];

        const fullChunks = [
          `# ${title} — Complete Documentation`,
          "",
          `> ${description}`,
          `> Source: ${baseUrl}/`,
          "",
        ];

        for (const section of sections) {
          indexLines.push(`## ${section.heading}`, "");
          for (const doc of section.docs) {
            const desc = doc.description ? `: ${doc.description}` : "";
            indexLines.push(`- [${doc.title}](${doc.url})${desc}`);

            fullChunks.push(
              `---`,
              "",
              `# ${doc.title}`,
              "",
              `URL: ${doc.url}`,
              "",
              doc.body,
              "",
            );
          }
          indexLines.push("");
        }

        writeFileSync(join(outDir, "llms.txt"), indexLines.join("\n").trimEnd() + "\n", "utf8");
        writeFileSync(
          join(outDir, "llms-full.txt"),
          fullChunks.join("\n").trimEnd() + "\n",
          "utf8",
        );
      },
    },
  };
}
