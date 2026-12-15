import { defineRouteMiddleware } from "@astrojs/starlight/route-data";
import packageJson from "../../package.json";
import { API_INDEX_IDS as API_INDEX_ID_LIST } from "./api-index-routes.mjs";

const SITE_URL = "https://darkiee12.github.io";
const BASE_PATH = "/effecord";

const API_INDEX_IDS = new Set(API_INDEX_ID_LIST);

export const onRequest = defineRouteMiddleware((context) => {
  const { starlightRoute } = context.locals;
  const id = starlightRoute.id.replace(/\/index$/, "");

  if (id.startsWith("api/") && !API_INDEX_IDS.has(id)) {
    starlightRoute.head.push({
      tag: "meta",
      attrs: { name: "robots", content: "noindex, follow" },
    });
  }

  const canonical = new URL(context.url.pathname, SITE_URL).href;
  const isHome = id === "" || id === "index";

  if (isHome) {
    starlightRoute.head.push({
      tag: "script",
      attrs: { type: "application/ld+json" },
      content: JSON.stringify({
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "WebSite",
            "@id": `${SITE_URL}${BASE_PATH}/#website`,
            name: "effecord",
            url: `${SITE_URL}${BASE_PATH}/`,
            description: starlightRoute.entry.data.description,
          },
          {
            "@type": "SoftwareSourceCode",
            "@id": `${SITE_URL}${BASE_PATH}/#software`,
            name: "effecord",
            description: starlightRoute.entry.data.description,
            url: `${SITE_URL}${BASE_PATH}/`,
            codeRepository: "https://github.com/Darkiee12/effecord",
            programmingLanguage: "TypeScript",
            runtimePlatform: ["Cloudflare Workers", "Bun", "Deno", "Node.js"],
            version: packageJson.version,
            license: "https://opensource.org/licenses/MIT",
            author: {
              "@type": "Person",
              name: "Darkiee12",
              url: "https://github.com/Darkiee12",
            },
            sameAs: [
              "https://github.com/Darkiee12/effecord",
              "https://www.npmjs.com/package/effecord",
            ],
            keywords: [
              "discord",
              "discord-api",
              "discord-v10",
              "discord-interactions",
              "effect",
              "effect-ts",
              "effect-v4",
              "typescript",
              "cloudflare-workers",
              "serverless",
              "bun",
              "deno",
            ],
          },
        ],
      }),
    });
  } else if (!id.startsWith("api/")) {
    const segments = id.split("/").filter(Boolean);
    const breadcrumbItems = [
      {
        "@type": "ListItem",
        position: 1,
        name: "effecord",
        item: `${SITE_URL}${BASE_PATH}/`,
      },
      ...segments.map((seg, idx) => ({
        "@type": "ListItem",
        position: idx + 2,
        name:
          idx === segments.length - 1
            ? starlightRoute.entry.data.title
            : seg.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
        ...(idx === segments.length - 1 ? { item: canonical } : {}),
      })),
    ];

    starlightRoute.head.push({
      tag: "script",
      attrs: { type: "application/ld+json" },
      content: JSON.stringify({
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "TechArticle",
            headline: starlightRoute.entry.data.title,
            description: starlightRoute.entry.data.description,
            url: canonical,
            isPartOf: { "@id": `${SITE_URL}${BASE_PATH}/#website` },
            author: {
              "@type": "Person",
              name: "Darkiee12",
              url: "https://github.com/Darkiee12",
            },
          },
          {
            "@type": "BreadcrumbList",
            itemListElement: breadcrumbItems,
          },
        ],
      }),
    });
  }
});
