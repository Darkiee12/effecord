import { defineRouteMiddleware } from "@astrojs/starlight/route-data";
import packageJson from "../../package.json";
import { API_INDEX_IDS as API_INDEX_ID_LIST } from "./api-index-routes.mjs";

const SITE_URL = "https://darkiee12.github.io";
const BASE_PATH = "/effecord";

const API_INDEX_IDS = new Set(API_INDEX_ID_LIST);

const API_INDEX_DESCRIPTIONS: Record<string, string> = {
  api: "Complete TypeScript API reference for effecord—browse modules for REST, Gateway, Interactions, Builders, Cache, Models, Config, and Utilities.",
  "api/builders": "API reference for effecord/builders—compile-time bounded EmbedBuilder, Discord Components V2, MessageBuilder, and ModalBuilder types.",
  "api/cache": "API reference for effecord/cache—DiscordCache, bounded stores, per-guild retention policies, read-through REST, and Redis cache drivers.",
  "api/client": "API reference for effecord/client—DiscordClient.layer, DiscordClient.run, DiscordClient.runWithCache, and supervised bot lifecycles.",
  "api/config": "API reference for effecord/config—DiscordConfig service, DiscordConfig.layer, DiscordConfig.fromEnv, and runtime gateway/REST options.",
  "api/gateway": "API reference for effecord/gateway—DiscordGateway, GatewaySharder, ShardStateStore, collectors, chunkGuild, and event stream helpers.",
  "api/interactions": "API reference for effecord/interactions—SlashCommand, UserCommand, MessageCommand, InteractionRouter, WebFetchHandler, and sync helpers.",
  "api/interactions/fast": "API reference for effecord/interactions/fast—zero-Schema fastInteractionCodec for low-CPU Cloudflare Workers Discord HTTP interactions.",
  "api/model": "API reference for effecord/model—Effect v4 Schema-validated Discord API v10 models, enums, gateway payloads, and typed BigInt BitSets.",
  "api/model/snowflake": "API reference for effecord/model/snowflake—branded Discord Snowflake ID types, timestamps, and Effect Schema validation utilities.",
  "api/rest": "API reference for effecord/rest—DiscordRest, 22 typed Discord v10 endpoint groups, DiscordRateLimitCoordinator, and Multipart uploads.",
  "api/util": "API reference for effecord/util—Stream cursor paginators, Discord permission calculators, Markdown formatting, CDN URLs, and OAuth2 helpers.",
};

const upsertHeadMeta = (
  head: Array<{ tag: string; attrs?: Record<string, string | boolean | undefined>; content?: string }>,
  attrKey: "name" | "property",
  attrValue: string,
  content: string,
) => {
  const existing = head.find((item) => item.tag === "meta" && item.attrs?.[attrKey] === attrValue);
  if (existing && existing.attrs) {
    existing.attrs.content = content;
    return;
  }
  head.push({ tag: "meta", attrs: { [attrKey]: attrValue, content } });
};

export const onRequest = defineRouteMiddleware((context) => {
  const { starlightRoute } = context.locals;
  const id = starlightRoute.id.replace(/\/index$/, "");

  if (id.startsWith("api/") && !API_INDEX_IDS.has(id)) {
    starlightRoute.head.push({
      tag: "meta",
      attrs: { name: "robots", content: "noindex, follow" },
    });
  }

  const apiDescription = API_INDEX_DESCRIPTIONS[id];
  if (apiDescription) {
    upsertHeadMeta(starlightRoute.head, "name", "description", apiDescription);
    upsertHeadMeta(starlightRoute.head, "property", "og:description", apiDescription);
    upsertHeadMeta(starlightRoute.head, "name", "twitter:description", apiDescription);
  }

  if (id === "api") {
    const titleTag = starlightRoute.head.find((item) => item.tag === "title");
    if (titleTag) {
      titleTag.content = "API Reference | effecord";
    }
    upsertHeadMeta(starlightRoute.head, "property", "og:title", "API Reference | effecord");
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
