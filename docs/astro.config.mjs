import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import starlightSidebarTopics from "starlight-sidebar-topics";
import starlightTypeDoc, { typeDocSidebarGroup } from "starlight-typedoc";
import llmsTxtIntegration from "./llms-txt-integration.mjs";

const SITE_URL = "https://darkiee12.github.io";
const BASE_PATH = "/effecord";
const OG_IMAGE_URL = `${SITE_URL}${BASE_PATH}/og-image.png`;
const SITE_DESCRIPTION =
  "Modular, type-safe Discord v10 primitives built on Effect for Edge Workers, Bun, Deno, and Node.";
const JSON_LD = JSON.stringify({
  "@context": "https://schema.org",
  "@type": "SoftwareSourceCode",
  name: "effecord",
  description: SITE_DESCRIPTION,
  url: `${SITE_URL}${BASE_PATH}/`,
  codeRepository: "https://github.com/Darkiee12/effecord",
  programmingLanguage: "TypeScript",
  runtimePlatform: ["Cloudflare Workers", "Bun", "Deno", "Node.js"],
  license: "https://github.com/Darkiee12/effecord/blob/main/LICENSE",
});

export default defineConfig({
  site: SITE_URL,
  base: BASE_PATH,
  integrations: [
    starlight({
      title: "effecord",
      logo: {
        dark: "./src/assets/effecord-logo-dark.svg",
        light: "./src/assets/effecord-logo-light.svg",
        alt: "effecord",
        replacesTitle: true,
      },
      description: SITE_DESCRIPTION,
      favicon: "/favicon.svg",
      customCss: ["./src/styles/custom.css"],
      components: {
        Banner: "./src/components/Banner.astro",
        Header: "./src/components/Header.astro",
        Search: "./src/components/Search.astro",
        ThemeSelect: "./src/components/ThemeSelect.astro",
      },
      head: [
        {
          tag: "meta",
          attrs: {
            name: "google-site-verification",
            content: "4yQWaODH82jKx7VsQu6e4uWX-X-3IWN6krJAs6W6ooc",
          },
        },
        { tag: "meta", attrs: { name: "theme-color", content: "#09090b" } },
        { tag: "meta", attrs: { property: "og:image", content: OG_IMAGE_URL } },
        { tag: "meta", attrs: { property: "og:image:width", content: "1200" } },
        { tag: "meta", attrs: { property: "og:image:height", content: "630" } },
        {
          tag: "meta",
          attrs: {
            property: "og:image:alt",
            content: "effecord — Modular, type-safe Discord API library built on Effect",
          },
        },
        { tag: "meta", attrs: { name: "twitter:image", content: OG_IMAGE_URL } },
        {
          tag: "script",
          attrs: { type: "application/ld+json" },
          content: JSON_LD,
        },
      ],
      social: [
        {
          icon: "github",
          label: "GitHub",
          href: "https://github.com/Darkiee12/effecord",
        },
      ],
      plugins: [
        starlightSidebarTopics([
          {
            label: "Guides",
            id: "guides",
            icon: "open-book",
            link: "/getting-started/installation/",
            items: [
              {
                label: "Getting Started",
                items: [
                  { label: "Installation", slug: "getting-started/installation" },
                  {
                    label: "Quickstart: Cloudflare Worker",
                    slug: "getting-started/quickstart-worker",
                  },
                  {
                    label: "Quickstart: Gateway Bot",
                    slug: "getting-started/quickstart-gateway",
                  },
                ],
              },
              {
                label: "Architecture",
                items: [
                  { label: "Library vs. Framework", slug: "architecture/library-vs-framework" },
                  {
                    label: "Edge Workers vs. Gateway",
                    slug: "architecture/edge-workers-vs-gateway",
                  },
                  {
                    label: "Subpaths & Tree-Shaking",
                    slug: "architecture/subpaths-and-tree-shaking",
                  },
                  {
                    label: "Effect Error & Layer Model",
                    slug: "architecture/effect-error-and-layer-model",
                  },
                ],
              },
              {
                label: "Module Overviews",
                items: [
                  { label: "Core & DiscordClient", slug: "reference/core-and-client" },
                  { label: "REST & Rate Limiter", slug: "reference/rest-and-ratelimiter" },
                  { label: "Gateway & Sharding", slug: "reference/gateway-and-sharding" },
                  { label: "Cache", slug: "reference/cache" },
                  {
                    label: "Interactions & Fast Codec",
                    slug: "reference/interactions-and-fast-codec",
                  },
                  { label: "Builders", slug: "reference/builders" },
                  { label: "Models & BitSets", slug: "reference/models-and-bitsets" },
                  {
                    label: "Utilities & Observability",
                    slug: "reference/utilities-and-observability",
                  },
                ],
              },
              {
                label: "Guides & Examples",
                items: [
                  {
                    label: "Pre-Decode Event Filtering",
                    slug: "guides/pre-decode-event-filtering",
                  },
                  {
                    label: "Custom Cache Drivers & Redis",
                    slug: "guides/custom-cache-drivers-and-redis",
                  },
                  {
                    label: "Deferred Followups & Files",
                    slug: "guides/deferred-followups-and-files",
                  },
                  { label: "Command Sync & Diffing", slug: "guides/command-sync-and-diffing" },
                  { label: "Examples Catalog", slug: "guides/examples-catalog" },
                ],
              },
            ],
          },
          {
            label: "Reference",
            id: "reference",
            icon: "seti:json",
            link: "/api/",
            items: [typeDocSidebarGroup],
          },
        ], {
          topics: {
            reference: ["/api", "/api/**"],
          },
        }),
        starlightTypeDoc({
          entryPoints: [
            "../src/config.ts",
            "../src/rest/index.ts",
            "../src/gateway/index.ts",
            "../src/cache/index.ts",
            "../src/model/snowflake.ts",
            "../src/model/index.ts",
            "../src/builders/index.ts",
            "../src/interactions/fast-codec.ts",
            "../src/interactions/index.ts",
            "../src/util/index.ts",
            "../src/index.ts",
          ],
          tsconfig: "../tsconfig.json",
          output: "api",
          sidebar: {
            label: "API Reference",
            collapsed: false,
          },
          typeDoc: {
            excludePrivate: true,
            excludeProtected: true,
            excludeInternal: true,
            excludeExternals: true,
            skipErrorChecking: true,
            readme: "none",
            entryFileName: "index",
            useCodeBlocks: true,
            expandObjects: true,
            parametersFormat: "table",
            propertiesFormat: "table",
            enumMembersFormat: "table",
            indexFormat: "table",
            plugin: ["./typedoc-effect-cleanup.mjs"],
            tableColumnSettings: {
              hideDefaults: true,
              hideInherited: true,
              hideOverrides: true,
              hideSources: true,
            },
            sort: ["source-order"],
          },
        }),
      ],
    }),
    llmsTxtIntegration({
      siteUrl: SITE_URL,
      basePath: BASE_PATH,
      title: "effecord",
      logo: {
        dark: "./src/assets/effecord-logo-dark.svg",
        light: "./src/assets/effecord-logo-light.svg",
        alt: "effecord",
        replacesTitle: true,
      },
      description: SITE_DESCRIPTION,
    }),
  ],
});
