import { describe, expect, test } from "bun:test";

import { DateTime, Effect, Redacted, Schema } from "effect";

import {
  decodeInteractionJsonFast,
  encodeInteractionResponseJsonFast,
} from "#interactions/fast-codec";
import { Interaction, InteractionCallbackType, InteractionType } from "#model/interaction";
import {
  AttachmentId,
  EmbedBitSet,
  EmbedMediaBitSet,
  MessageBitSet,
  UnfurledMediaBitSet,
} from "#model/message";
import { EmojiId } from "#model/emoji";
import { RoleId } from "#model/role";
import { SkuId, UserId } from "#model/user";
import { CreateInteractionResponseBody } from "#rest/payloads/interactions";

const decodeInteractionStrict = Schema.decodeUnknownEffect(Schema.fromJsonString(Interaction));

const encodeResponseStrict = Schema.encodeEffect(
  Schema.fromJsonString(CreateInteractionResponseBody),
);

const assertDecodeEquivalent = async (json: string): Promise<void> => {
  const strict = await Effect.runPromise(decodeInteractionStrict(json));
  const fast = await Effect.runPromise(decodeInteractionJsonFast(json));

  expect(fast).toEqual(strict);
  expect(Redacted.value(fast.token)).toBe(Redacted.value(strict.token));
};

const assertEncodeEquivalent = async (body: CreateInteractionResponseBody): Promise<void> => {
  const strictJson = await Effect.runPromise(encodeResponseStrict(body));
  const fastJson = await Effect.runPromise(encodeInteractionResponseJsonFast(body));

  expect(JSON.parse(fastJson)).toEqual(JSON.parse(strictJson));
};

const sampleUserWire = {
  id: "100000000000000001",
  username: "tester",
  discriminator: "0",
  global_name: "Tester",
  avatar: "a_hash",
  bot: false,
  flags: 64,
  public_flags: 128,
  premium_type: 2,
  email: "tester@example.com",
  avatar_decoration_data: {
    asset: "deco_asset",
    sku_id: "100000000000000099",
  },
  collectibles: {
    nameplate: {
      sku_id: "100000000000000098",
      asset: "np_asset",
      label: "Stars",
      palette: "berry",
    },
  },
  primary_guild: {
    identity_guild_id: "200000000000000001",
    identity_enabled: true,
    tag: "EFF",
    badge: "badge_hash",
  },
};

const sampleMemberWire = {
  user: sampleUserWire,
  nick: "Nick",
  avatar: null,
  roles: ["300000000000000001"],
  joined_at: "2025-01-01T00:00:00.000Z",
  premium_since: "2025-02-01T00:00:00.000Z",
  deaf: false,
  mute: false,
  flags: 2,
  pending: false,
  permissions: "2147483647",
  communication_disabled_until: null,
};

const sampleChannelWire = {
  id: "400000000000000001",
  type: 0,
  guild_id: "200000000000000001",
  position: 1,
  name: "general",
  topic: "General chat",
  nsfw: false,
  last_message_id: "500000000000000001",
  rate_limit_per_user: 5,
  flags: 0,
  permissions: "2147483647",
};

describe("fast-codec interaction decoding equivalence", () => {
  test("matches Schema decoding for PingInteraction", async () => {
    await assertDecodeEquivalent(
      JSON.stringify({
        id: "900000000000000001",
        application_id: "800000000000000001",
        type: InteractionType.enums.Ping,
        token: "ping-token",
        version: 1,
        app_permissions: "2147483647",
        attachment_size_limit: 26214400,
        authorizing_integration_owners: {
          "0": "200000000000000001",
          "1": "100000000000000001",
        },
        entitlements: [
          {
            id: "700000000000000001",
            sku_id: "100000000000000099",
            application_id: "800000000000000001",
            user_id: "100000000000000001",
            type: 8,
            deleted: false,
            starts_at: "2025-01-01T00:00:00.000Z",
            ends_at: null,
            consumed: false,
          },
        ],
      }),
    );
  });

  test("matches Schema decoding for ApplicationCommandInteraction with nested options and resolved data", async () => {
    await assertDecodeEquivalent(
      JSON.stringify({
        id: "900000000000000002",
        application_id: "800000000000000001",
        type: InteractionType.enums.ApplicationCommand,
        token: "cmd-token",
        version: 1,
        guild_id: "200000000000000001",
        guild: {
          id: "200000000000000001",
          locale: "en-US",
          features: ["COMMUNITY", "FUTURE_EXPERIMENTAL_FEATURE"],
        },
        channel_id: "400000000000000001",
        channel: sampleChannelWire,
        member: sampleMemberWire,
        locale: "en-US",
        guild_locale: "en-US",
        context: 0,
        app_permissions: "1073741824",
        data: {
          id: "600000000000000001",
          name: "manage",
          type: 1,
          guild_id: "200000000000000001",
          options: [
            {
              type: 2,
              name: "users",
              options: [
                {
                  type: 1,
                  name: "inspect",
                  options: [
                    { type: 3, name: "reason", value: "audit" },
                    { type: 4, name: "limit", value: 10 },
                    { type: 5, name: "verbose", value: true },
                    { type: 6, name: "target", value: "100000000000000001" },
                    { type: 7, name: "channel", value: "400000000000000001" },
                    { type: 8, name: "role", value: "300000000000000001" },
                    { type: 9, name: "mention", value: "100000000000000001" },
                    { type: 10, name: "weight", value: 1.5 },
                    { type: 11, name: "file", value: "550000000000000001" },
                  ],
                },
              ],
            },
          ],
          resolved: {
            users: {
              "100000000000000001": sampleUserWire,
            },
            members: {
              "100000000000000001": {
                nick: "Nick",
                roles: ["300000000000000001"],
                joined_at: "2025-01-01T00:00:00.000Z",
                permissions: "2147483647",
                flags: 2,
              },
            },
            roles: {
              "300000000000000001": {
                id: "300000000000000001",
                name: "Moderator",
                color: 0x5865f2,
                colors: {
                  primary_color: 0x5865f2,
                  secondary_color: null,
                  tertiary_color: null,
                },
                hoist: true,
                position: 2,
                permissions: "2147483647",
                managed: false,
                mentionable: true,
                flags: 1,
              },
            },
            channels: {
              "400000000000000001": {
                id: "400000000000000001",
                type: 0,
                name: "general",
                permissions: "2147483647",
                flags: 0,
              },
            },
            attachments: {
              "550000000000000001": {
                id: "550000000000000001",
                filename: "report.txt",
                size: 128,
                url: "https://cdn.discordapp.com/attachments/1/2/report.txt",
                proxy_url: "https://media.discordapp.net/attachments/1/2/report.txt",
                flags: 1,
              },
            },
          },
        },
      }),
    );
  });

  test("matches Schema decoding for AutocompleteInteraction", async () => {
    await assertDecodeEquivalent(
      JSON.stringify({
        id: "900000000000000003",
        application_id: "800000000000000001",
        type: InteractionType.enums.ApplicationCommandAutocomplete,
        token: "auto-token",
        version: 1,
        user: sampleUserWire,
        context: 1,
        data: {
          id: "600000000000000002",
          name: "search",
          type: 1,
          options: [
            { type: 3, name: "query", value: "eff", focused: true },
            { type: 4, name: "count", value: "12", focused: true },
            { type: 10, name: "score", value: "3.14", focused: true },
          ],
        },
      }),
    );
  });

  test("matches Schema decoding for MessageComponentInteraction with Components V2 and rich message", async () => {
    await assertDecodeEquivalent(
      JSON.stringify({
        id: "900000000000000004",
        application_id: "800000000000000001",
        type: InteractionType.enums.MessageComponent,
        token: "comp-token",
        version: 1,
        guild_id: "200000000000000001",
        channel_id: "400000000000000001",
        member: sampleMemberWire,
        data: {
          custom_id: "dashboard:refresh",
          component_type: 2,
        },
        message: {
          id: "500000000000000001",
          channel_id: "400000000000000001",
          author: sampleUserWire,
          content: "",
          timestamp: "2026-01-01T12:00:00.000Z",
          edited_timestamp: null,
          tts: false,
          mention_everyone: false,
          mentions: [sampleUserWire],
          mention_roles: ["300000000000000001"],
          attachments: [
            {
              id: "550000000000000002",
              filename: "banner.png",
              size: 4096,
              url: "https://cdn.discordapp.com/attachments/1/2/banner.png",
              proxy_url: "https://media.discordapp.net/attachments/1/2/banner.png",
              width: 800,
              height: 400,
              flags: 2,
            },
          ],
          embeds: [
            {
              title: "Status",
              type: "rich",
              description: "All systems operational",
              url: "https://status.example.com",
              timestamp: "2026-01-01T12:00:00.000Z",
              color: 0x57f287,
              footer: { text: "Effecord" },
              author: { name: "Monitor", url: "https://example.com" },
              fields: [{ name: "CPU", value: "0.4ms", inline: true }],
              flags: 1,
            },
          ],
          reactions: [
            {
              count: 3,
              count_details: { burst: 1, normal: 2 },
              me: true,
              me_burst: false,
              emoji: { id: null, name: "🔥" },
              burst_colors: ["#ff0000"],
            },
          ],
          pinned: false,
          type: 0,
          flags: 32768,
          components: [
            {
              type: 17,
              id: 1,
              accent_color: 0x5865f2,
              spoiler: false,
              components: [
                {
                  type: 9,
                  id: 2,
                  components: [{ type: 10, id: 3, content: "# Dashboard" }],
                  accessory: {
                    type: 2,
                    id: 4,
                    style: 1,
                    custom_id: "dashboard:refresh",
                    label: "Refresh",
                    emoji: { id: null, name: "🔄" },
                  },
                },
                { type: 14, id: 5, divider: true, spacing: 1 },
                {
                  type: 12,
                  id: 6,
                  items: [
                    {
                      media: {
                        url: "https://cdn.discordapp.com/attachments/1/2/banner.png",
                        flags: 1,
                      },
                      description: "Banner",
                      spoiler: false,
                    },
                  ],
                },
                {
                  type: 13,
                  id: 7,
                  file: { url: "attachment://report.txt" },
                  spoiler: false,
                },
                {
                  type: 1,
                  id: 8,
                  components: [
                    {
                      type: 3,
                      id: 9,
                      custom_id: "dashboard:filter",
                      options: [
                        { label: "All", value: "all", default: true },
                        { label: "Errors", value: "errors" },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      }),
    );
  });

  test("matches Schema decoding for ModalSubmitInteraction with ActionRow and V2 Labels", async () => {
    await assertDecodeEquivalent(
      JSON.stringify({
        id: "900000000000000005",
        application_id: "800000000000000001",
        type: InteractionType.enums.ModalSubmit,
        token: "modal-token",
        version: 1,
        user: sampleUserWire,
        data: {
          custom_id: "feedback:modal",
          components: [
            {
              type: 1,
              components: [{ type: 4, custom_id: "title", value: "Fast codec" }],
            },
            {
              type: 18,
              id: 10,
              component: {
                type: 3,
                id: 11,
                custom_id: "category",
                values: ["perf"],
              },
            },
            {
              type: 18,
              id: 12,
              component: {
                type: 5,
                id: 13,
                custom_id: "reviewer",
                values: ["100000000000000001"],
              },
            },
            {
              type: 18,
              id: 14,
              component: {
                type: 19,
                id: 15,
                custom_id: "attachments",
                values: ["550000000000000001"],
              },
            },
            {
              type: 18,
              id: 16,
              component: {
                type: 21,
                id: 17,
                custom_id: "priority",
                value: "high",
              },
            },
            {
              type: 18,
              id: 18,
              component: {
                type: 22,
                id: 19,
                custom_id: "tags",
                values: ["workers", "v8"],
              },
            },
            {
              type: 18,
              id: 20,
              component: {
                type: 23,
                id: 21,
                custom_id: "notify",
                value: true,
              },
            },
          ],
        },
      }),
    );
  });

  test("rejects invalid JSON, missing required fields, and invalid values with SchemaError", async () => {
    const invalidPayloads = [
      "{not-json",
      "[]",
      "null",
      JSON.stringify({ id: "900000000000000001", type: 1, version: 1 }),
      JSON.stringify({
        id: "not-a-snowflake",
        application_id: "800000000000000001",
        type: 1,
        token: "tok",
        version: 1,
      }),
      JSON.stringify({
        id: "900000000000000001",
        application_id: "800000000000000001",
        type: 99,
        token: "tok",
        version: 1,
      }),
      JSON.stringify({
        id: "900000000000000001",
        application_id: "800000000000000001",
        type: 1,
        token: "tok",
        version: 2,
      }),
    ];

    const errors = await Promise.all(
      invalidPayloads.map((payload) =>
        Effect.runPromise(decodeInteractionJsonFast(payload).pipe(Effect.flip)),
      ),
    );

    for (const error of errors) {
      expect(error).toBeInstanceOf(Schema.SchemaError);
    }
  });
});

describe("fast-codec response encoding equivalence", () => {
  test("matches Schema encoding for Pong, Deferred, UpdateMessage, PremiumRequired, LaunchActivity", async () => {
    await assertEncodeEquivalent({ type: InteractionCallbackType.enums.Pong });
    await assertEncodeEquivalent({
      type: InteractionCallbackType.enums.DeferredChannelMessageWithSource,
    });
    await assertEncodeEquivalent({
      type: InteractionCallbackType.enums.DeferredChannelMessageWithSource,
      data: { flags: MessageBitSet.of("Ephemeral") },
    });
    await assertEncodeEquivalent({
      type: InteractionCallbackType.enums.DeferredUpdateMessage,
    });
    await assertEncodeEquivalent({
      type: InteractionCallbackType.enums.UpdateMessage,
    });
    await assertEncodeEquivalent({
      type: InteractionCallbackType.enums.UpdateMessage,
      data: { content: "Updated!" },
    });
    await assertEncodeEquivalent({
      type: InteractionCallbackType.enums.PremiumRequired,
    });
    await assertEncodeEquivalent({
      type: InteractionCallbackType.enums.LaunchActivity,
    });
  });

  test("matches Schema encoding for ChannelMessageWithSource with BitSet flags, Components V2, embeds, and allowedMentions", async () => {
    const roleId = Schema.decodeSync(RoleId)("300000000000000001");
    const userId = Schema.decodeSync(UserId)("100000000000000001");
    const skuId = Schema.decodeSync(SkuId)("100000000000000099");
    const attachmentId = Schema.decodeSync(AttachmentId)("550000000000000001");

    await assertEncodeEquivalent({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: {
        tts: false,
        content: "Hello",
        flags: MessageBitSet.of("Ephemeral", "IsComponentsV2"),
        allowedMentions: {
          parse: ["users"],
          roles: [roleId],
          users: [userId],
          repliedUser: false,
        },
        attachments: [
          {
            id: attachmentId,
            filename: "report.txt",
            description: "Summary",
          },
        ],
        embeds: [
          {
            title: "Build Status",
            type: "rich",
            description: "Passed",
            url: "https://example.com/build",
            timestamp: DateTime.makeUnsafe("2026-01-01T12:00:00.000Z"),
            color: 0x57f287,
            footer: { text: "CI", iconUrl: "https://example.com/ci.png" },
            provider: { name: "Effecord", url: "https://example.com" },
            author: {
              name: "Bot",
              url: "https://example.com/bot",
              iconUrl: "https://example.com/bot.png",
            },
            image: {
              url: "https://example.com/img.png",
              width: 640,
              height: 480,
              flags: EmbedMediaBitSet.of("IsAnimated"),
            },
            thumbnail: { url: "https://example.com/thumb.png" },
            fields: [{ name: "Latency", value: "0.2ms", inline: true }],
            flags: EmbedBitSet.of("IsContentInventoryEntry"),
          },
        ],
        components: [
          {
            type: 17,
            id: 1,
            accentColor: 0x5865f2,
            spoiler: false,
            components: [
              {
                type: 9,
                id: 2,
                components: [{ type: 10, id: 3, content: "## Worker Metrics" }],
                accessory: {
                  type: 11,
                  id: 4,
                  media: {
                    url: "https://example.com/thumb.png",
                    flags: UnfurledMediaBitSet.of("IsAnimated"),
                  },
                  description: "Thumbnail",
                  spoiler: false,
                },
              },
              { type: 14, id: 5, divider: true, spacing: 2 },
              {
                type: 12,
                id: 6,
                items: [
                  {
                    media: { url: "https://example.com/chart.png" },
                    description: "Chart",
                    spoiler: false,
                  },
                ],
              },
              {
                type: 13,
                id: 7,
                file: { url: "attachment://report.txt" },
                spoiler: false,
              },
              {
                type: 1,
                id: 8,
                components: [
                  {
                    type: 2,
                    style: 1,
                    customId: "action:ok",
                    label: "OK",
                    emoji: { id: null, name: "✅" },
                  },
                  {
                    type: 2,
                    style: 5,
                    url: "https://example.com",
                    label: "Docs",
                  },
                  {
                    type: 2,
                    style: 6,
                    skuId,
                  },
                ],
              },
              {
                type: 1,
                id: 9,
                components: [
                  {
                    type: 8,
                    customId: "pick:channel",
                    placeholder: "Select channel",
                    channelTypes: [0, 5],
                    minValues: 1,
                    maxValues: 2,
                  },
                ],
              },
            ],
          },
        ],
      },
    });
  });

  test("matches Schema encoding for AutocompleteResult and Modal with V2 Labels", async () => {
    await assertEncodeEquivalent({
      type: InteractionCallbackType.enums.ApplicationCommandAutocompleteResult,
      data: {
        choices: [
          {
            name: "Fast mode",
            value: "fast",
            nameLocalizations: { fr: "Mode rapide" },
            nameLocalized: "Fast mode",
          },
          {
            name: "Strict mode",
            value: "strict",
            nameLocalizations: null,
          },
        ],
      },
    });

    await assertEncodeEquivalent({
      type: InteractionCallbackType.enums.Modal,
      data: {
        customId: "settings:modal",
        title: "Worker Settings",
        components: [
          {
            type: 1,
            components: [
              {
                type: 4,
                customId: "notes",
                style: 2,
                minLength: 1,
                maxLength: 200,
                required: false,
                placeholder: "Notes...",
              },
            ],
          },
          {
            type: 10,
            id: 2,
            content: "Configure runtime behavior",
          },
          {
            type: 18,
            id: 3,
            label: "Mode",
            description: "Validation mode",
            component: {
              type: 21,
              id: 4,
              customId: "mode",
              required: true,
              options: [
                { value: "fast", label: "Fast", default: true },
                { value: "strict", label: "Strict", description: "Full Schema" },
              ],
            },
          },
          {
            type: 18,
            id: 5,
            label: "Features",
            component: {
              type: 22,
              id: 6,
              customId: "features",
              minValues: 0,
              maxValues: 2,
              options: [
                { value: "cache", label: "Key Cache", default: true },
                { value: "ctx", label: "Request Context" },
              ],
            },
          },
          {
            type: 18,
            id: 7,
            label: "Upload",
            component: {
              type: 19,
              id: 8,
              customId: "upload",
              minValues: 1,
              maxValues: 3,
              required: false,
              fileTypes: ["application/json"],
            },
          },
        ],
      },
    });

    await assertEncodeEquivalent({
      type: InteractionCallbackType.enums.Modal,
      data: {
        customId: "confirm:modal",
        title: "Confirm",
        components: [
          {
            type: 18,
            id: 9,
            label: "Confirm",
            component: {
              type: 23,
              id: 10,
              customId: "confirm",
              default: true,
            },
          },
        ],
      },
    });
  });
});

describe("fast-codec forward-compatibility and poll parity", () => {
  test("matches Schema decoding for UnknownMessageComponentInteractionData", async () => {
    await assertDecodeEquivalent(
      JSON.stringify({
        id: "910000000000000010",
        application_id: "900000000000000001",
        type: 3,
        token: "token-unknown-mc",
        version: 1,
        data: {
          custom_id: "future:widget",
          component_type: 99,
          extra_field: "preserved",
        },
        message: {
          id: "910000000000000011",
          channel_id: "910000000000000012",
          author: {
            id: "910000000000000013",
            username: "bot",
            discriminator: "0000",
            global_name: null,
            avatar: null,
          },
          content: "",
          timestamp: "2026-01-01T00:00:00.000Z",
          edited_timestamp: null,
          tts: false,
          mention_everyone: false,
          mentions: [],
          mention_roles: [],
          attachments: [],
          embeds: [],
          pinned: false,
          type: 0,
        },
      }),
    );
  });

  test("matches Schema decoding for CheckpointCardComponent (type 20), UnknownComponent, ReceivedEmbedType, and ReceivedMessageType", async () => {
    await assertDecodeEquivalent(
      JSON.stringify({
        id: "910000000000000020",
        application_id: "900000000000000001",
        type: 3,
        token: "token-forward-compat-msg",
        version: 1,
        data: {
          custom_id: "btn:ok",
          component_type: 2,
        },
        message: {
          id: "910000000000000021",
          channel_id: "910000000000000022",
          author: {
            id: "910000000000000023",
            username: "bot",
            discriminator: "0000",
            global_name: null,
            avatar: null,
          },
          content: "forward compat",
          timestamp: "2026-01-01T00:00:00.000Z",
          edited_timestamp: null,
          tts: false,
          mention_everyone: false,
          mentions: [],
          mention_roles: [],
          attachments: [],
          embeds: [
            {
              title: "Future Embed",
              type: "future_embed_kind",
            },
          ],
          components: [
            {
              type: 20,
              id: 1,
              checkpoint_data: { season: 2026, badge: "gold" },
            },
            {
              type: 99,
              id: 2,
              future_prop: true,
            },
            {
              type: 17,
              id: 3,
              components: [
                {
                  type: 20,
                  checkpoint_data: { nested: true },
                },
                {
                  type: 98,
                  custom: "container-child",
                },
              ],
            },
          ],
          pinned: false,
          type: 99,
        },
      }),
    );
  });

  test("matches Schema decoding for UnknownModalSubmitLabelChildComponent and UnknownModalSubmitComponent", async () => {
    await assertDecodeEquivalent(
      JSON.stringify({
        id: "910000000000000030",
        application_id: "900000000000000001",
        type: 5,
        token: "token-forward-compat-modal",
        version: 1,
        data: {
          custom_id: "modal:future",
          components: [
            {
              type: 18,
              id: 1,
              component: {
                type: 99,
                id: 2,
                custom_id: "future_input",
                value: "abc",
              },
            },
            {
              type: 1,
              id: 3,
              components: [
                {
                  type: 97,
                  custom_id: "row_future",
                },
              ],
            },
            {
              type: 96,
              id: 4,
              extra: 123,
            },
          ],
        },
      }),
    );
  });

  test("matches Schema encoding for outbound PollCreateRequest on ChannelMessageWithSource", async () => {
    await assertEncodeEquivalent({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: {
        content: "Vote now",
        poll: {
          question: { text: "Best runtime?" },
          answers: [
            { pollMedia: { text: "workerd", emoji: { name: "⚡" } } },
            { pollMedia: { text: "Bun" } },
          ],
          duration: 24,
          allowMultiselect: true,
          layoutType: 1,
        },
      },
    });
  });
});

describe("fast-codec negative equivalence and remaining encoder branches", () => {
  const assertDecodeRejectsEquivalently = async (json: string): Promise<void> => {
    const strictErr = await Effect.runPromise(decodeInteractionStrict(json).pipe(Effect.flip));
    const fastErr = await Effect.runPromise(decodeInteractionJsonFast(json).pipe(Effect.flip));

    expect(strictErr).toBeInstanceOf(Schema.SchemaError);
    expect(fastErr).toBeInstanceOf(Schema.SchemaError);
  };

  test("rejects malformed nested snowflakes, invalid timestamps, invalid types, negative flags, and non-string tokens equivalently", async () => {
    const baseCommand = {
      id: "900000000000000002",
      application_id: "920000000000000001",
      type: 2,
      token: "valid-token",
      version: 1,
      guild_id: "200000000000000001",
      member: sampleMemberWire,
      data: {
        id: "910000000000000001",
        name: "ping",
        type: 1,
      },
    };

    const invalidPayloads: ReadonlyArray<string> = [
      JSON.stringify({ ...baseCommand, guild_id: "not-a-snowflake" }),
      JSON.stringify({
        ...baseCommand,
        member: { ...sampleMemberWire, roles: ["bad-role-id"] },
      }),
      JSON.stringify({
        ...baseCommand,
        member: { ...sampleMemberWire, user: { ...sampleUserWire, id: "18446744073709551616" } },
      }),
      JSON.stringify({
        ...baseCommand,
        member: { ...sampleMemberWire, joined_at: "not-a-timestamp" },
      }),
      JSON.stringify({
        ...baseCommand,
        member: { ...sampleMemberWire, premium_since: "2025-99-99T99:99:99.000Z" },
      }),
      JSON.stringify({
        ...baseCommand,
        data: {
          id: "910000000000000001",
          name: "ping",
          type: 1,
          options: [{ name: "bad", type: 99, value: "oops" }],
        },
      }),
      JSON.stringify({
        id: "900000000000000003",
        application_id: "920000000000000001",
        type: 3,
        token: "comp-token",
        version: 1,
        data: {
          custom_id: "btn:bad",
          component_type: -1,
        },
      }),
      JSON.stringify({
        id: "900000000000000003",
        application_id: "920000000000000001",
        type: 3,
        token: "comp-token",
        version: 1,
        message: {
          id: "500000000000000002",
          channel_id: "400000000000000001",
          author: sampleUserWire,
          content: "hi",
          timestamp: "2025-01-01T00:00:00.000Z",
          edited_timestamp: null,
          tts: false,
          mention_everyone: false,
          mentions: [],
          mention_roles: [],
          attachments: [],
          embeds: [],
          pinned: false,
          type: 0,
          components: [
            {
              type: 1,
              components: [{ type: 2, style: 99, custom_id: "btn:invalid-style", label: "Bad" }],
            },
          ],
        },
        data: {
          custom_id: "btn:invalid-style",
          component_type: 2,
        },
      }),
      JSON.stringify({
        ...baseCommand,
        member: { ...sampleMemberWire, flags: -1 },
      }),
      JSON.stringify({
        ...baseCommand,
        member: { ...sampleMemberWire, user: { ...sampleUserWire, flags: -4 } },
      }),
      JSON.stringify({ ...baseCommand, token: 12345 }),
      JSON.stringify({ ...baseCommand, token: null }),
    ];

    await Promise.all(invalidPayloads.map(assertDecodeRejectsEquivalently));
  });

  test("matches Schema encoding for UserSelect/RoleSelect/MentionableSelect defaultValues, Modal select in Label, and Button custom animated emoji", async () => {
    const userId = Schema.decodeSync(UserId)("100000000000000001");
    const roleId = Schema.decodeSync(RoleId)("300000000000000001");
    const emojiId = Schema.decodeSync(EmojiId)("700000000000000001");

    await assertEncodeEquivalent({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: {
        content: "Select entities and click animated button",
        components: [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 2,
                customId: "btn:animated",
                label: "Party",
                emoji: { id: emojiId, name: "party", animated: true },
              },
            ],
          },
          {
            type: 1,
            components: [
              {
                type: 5,
                customId: "select:user",
                placeholder: "Pick users",
                minValues: 1,
                maxValues: 2,
                defaultValues: [{ id: userId, type: "user" }],
              },
            ],
          },
          {
            type: 1,
            components: [
              {
                type: 6,
                customId: "select:role",
                placeholder: "Pick roles",
                defaultValues: [{ id: roleId, type: "role" }],
              },
            ],
          },
          {
            type: 1,
            components: [
              {
                type: 7,
                customId: "select:mentionable",
                placeholder: "Pick mentionables",
                defaultValues: [
                  { id: userId, type: "user" },
                  { id: roleId, type: "role" },
                ],
              },
            ],
          },
        ],
      },
    });

    await assertEncodeEquivalent({
      type: InteractionCallbackType.enums.Modal,
      data: {
        customId: "modal:select-labels",
        title: "Assign Reviewers",
        components: [
          {
            type: 18,
            id: 1,
            label: "Priority",
            description: "Choose a priority tier",
            component: {
              type: 3,
              customId: "priority",
              placeholder: "Select priority",
              options: [
                {
                  label: "High",
                  value: "high",
                  emoji: { id: emojiId, name: "party", animated: true },
                  default: true,
                },
                { label: "Normal", value: "normal" },
              ],
            },
          },
          {
            type: 18,
            id: 2,
            label: "Reviewers",
            component: {
              type: 5,
              customId: "reviewers",
              defaultValues: [{ id: userId, type: "user" }],
            },
          },
        ],
      },
    });
  });

  test("matches Schema decoding and encoding for Collapsible, OverflowMenu, MenuActionItem, Thumbnail size, and ColorPicker", async () => {
    await assertDecodeEquivalent(
      JSON.stringify({
        id: "900000000000000026",
        application_id: "920000000000000001",
        type: 3,
        token: "menu-action-token",
        version: 1,
        message: {
          id: "500000000000000026",
          channel_id: "400000000000000001",
          author: sampleUserWire,
          content: "",
          timestamp: "2026-12-18T00:00:00.000Z",
          edited_timestamp: null,
          tts: false,
          mention_everyone: false,
          mentions: [],
          mention_roles: [],
          attachments: [],
          embeds: [],
          pinned: false,
          type: 0,
          flags: 32768,
          components: [
            {
              type: 9,
              components: [{ type: 10, content: "Preview" }],
              accessory: {
                type: 11,
                size: 2,
                media: { url: "https://cdn.discordapp.com/attachments/1/2/thumb.webp" },
              },
            },
            {
              type: 1,
              components: [
                { type: 2, style: 1, custom_id: "mute", label: "Mute" },
                {
                  type: 25,
                  id: 10,
                  groups: [
                    {
                      label: "Actions",
                      components: [
                        { type: 26, id: 11, custom_id: "kick", label: "Kick", style: 1 },
                        {
                          type: 26,
                          id: 12,
                          label: "Docs",
                          style: 3,
                          url: "https://docs.discord.com",
                        },
                      ],
                    },
                  ],
                },
              ],
            },
            {
              type: 24,
              id: 20,
              items: [
                {
                  label: "Details",
                  description: "Extra info",
                  expanded: true,
                  components: [{ type: 10, content: "Expanded content" }],
                },
              ],
            },
          ],
        },
        data: {
          custom_id: "kick",
          component_type: 26,
          id: 11,
        },
      }),
    );

    await assertDecodeEquivalent(
      JSON.stringify({
        id: "900000000000000028",
        application_id: "920000000000000001",
        type: 5,
        token: "color-modal-token",
        version: 1,
        data: {
          custom_id: "team_setup",
          components: [
            {
              type: 18,
              id: 1,
              component: { type: 28, id: 2, custom_id: "accent", value: 0x57f287 },
            },
            {
              type: 18,
              id: 3,
              component: { type: 28, id: 4, custom_id: "banner", value: null },
            },
          ],
        },
      }),
    );

    await assertEncodeEquivalent({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: {
        components: [
          {
            type: 9,
            components: [{ type: 10, content: "Card" }],
            accessory: {
              type: 11,
              size: 1,
              media: { url: "https://cdn.discordapp.com/attachments/1/2/a.webp" },
            },
          },
          {
            type: 1,
            components: [
              {
                type: 25,
                groups: [
                  {
                    label: "More",
                    components: [
                      { type: 26, customId: "edit", label: "Edit", style: 1 },
                      { type: 26, label: "Open", style: 3, url: "https://example.com" },
                    ],
                  },
                ],
              },
            ],
          },
          {
            type: 24,
            items: [
              {
                label: "Changelog",
                expanded: true,
                components: [{ type: 10, content: "Notes" }],
              },
            ],
          },
        ],
      },
    });

    await assertEncodeEquivalent({
      type: InteractionCallbackType.enums.Modal,
      data: {
        customId: "team_setup",
        title: "Team Setup",
        components: [
          {
            type: 18,
            id: 1,
            label: "Accent color",
            component: {
              type: 28,
              id: 2,
              customId: "accent_color",
              required: true,
              default: 0x5865f2,
            },
          },
        ],
      },
    });
  });

  test("rejects invalid Dec 2026 component bounds equivalently to Schema", async () => {
    const makeComponentMsg = (components: ReadonlyArray<object>) =>
      JSON.stringify({
        id: "900000000000000029",
        application_id: "920000000000000001",
        type: 3,
        token: "tok",
        version: 1,
        message: {
          id: "930000000000000029",
          channel_id: "940000000000000001",
          author: { id: "950000000000000001", username: "bot", discriminator: "0000" },
          content: "",
          timestamp: "2026-12-18T00:00:00.000Z",
          components,
        },
        data: { custom_id: "kick", component_type: 26 },
      });

    interface RawMenuActionItemFixture {
      readonly type: number;
      readonly style?: number;
      readonly custom_id?: string;
      readonly url?: string;
      readonly label?: string;
      readonly description?: string;
    }

    const wrapMenuActionItem = (item: RawMenuActionItemFixture) =>
      makeComponentMsg([
        {
          type: 1,
          components: [{ type: 25, groups: [{ components: [item] }] }],
        },
      ]);

    const makeValidItem = (index: number) => ({
      type: 26,
      style: 1,
      custom_id: `act_${index}`,
      label: `Action ${index}`,
    });

    const makeColorModal = (value: number) =>
      JSON.stringify({
        id: "900000000000000030",
        application_id: "920000000000000001",
        type: 5,
        token: "tok",
        version: 1,
        data: {
          custom_id: "team_setup",
          components: [
            {
              type: 18,
              component: { type: 28, custom_id: "accent", value },
            },
          ],
        },
      });

    const invalidPayloads: ReadonlyArray<string> = [
      wrapMenuActionItem({ type: 26, style: 1, custom_id: "k", label: "" }),
      wrapMenuActionItem({ type: 26, style: 1, custom_id: "k", label: "a".repeat(81) }),
      wrapMenuActionItem({ type: 26, style: 1, custom_id: "k", label: "Kick", description: "" }),
      wrapMenuActionItem({
        type: 26,
        style: 1,
        custom_id: "k",
        label: "Kick",
        description: "a".repeat(101),
      }),
      wrapMenuActionItem({ type: 26, style: 1, custom_id: "", label: "Kick" }),
      wrapMenuActionItem({ type: 26, style: 1, custom_id: "a".repeat(101), label: "Kick" }),
      wrapMenuActionItem({
        type: 26,
        style: 3,
        url: "https://example.com/" + "a".repeat(500),
        label: "Docs",
      }),
      wrapMenuActionItem({ type: 26, style: 99, custom_id: "k", label: "Kick" }),
      makeComponentMsg([
        {
          type: 1,
          components: [{ type: 25, groups: [{ label: "", components: [makeValidItem(1)] }] }],
        },
      ]),
      makeComponentMsg([
        {
          type: 1,
          components: [
            { type: 25, groups: [{ label: "a".repeat(81), components: [makeValidItem(1)] }] },
          ],
        },
      ]),
      makeComponentMsg([{ type: 1, components: [{ type: 25, groups: [{ components: [] }] }] }]),
      makeComponentMsg([
        {
          type: 1,
          components: [
            {
              type: 25,
              groups: [{ components: Array.from({ length: 9 }, (_, i) => makeValidItem(i)) }],
            },
          ],
        },
      ]),
      makeComponentMsg([{ type: 1, components: [{ type: 25, groups: [] }] }]),
      makeComponentMsg([
        {
          type: 1,
          components: [
            {
              type: 25,
              groups: Array.from({ length: 9 }, (_, i) => ({ components: [makeValidItem(i)] })),
            },
          ],
        },
      ]),
      makeComponentMsg([
        {
          type: 1,
          components: [
            {
              type: 25,
              groups: [
                { components: Array.from({ length: 5 }, (_, i) => makeValidItem(i)) },
                { components: Array.from({ length: 4 }, (_, i) => makeValidItem(i + 5)) },
              ],
            },
          ],
        },
      ]),
      makeComponentMsg([
        { type: 24, items: [{ label: "", components: [{ type: 10, content: "Body" }] }] },
      ]),
      makeComponentMsg([
        {
          type: 24,
          items: [{ label: "a".repeat(101), components: [{ type: 10, content: "Body" }] }],
        },
      ]),
      makeComponentMsg([
        {
          type: 24,
          items: [{ label: "Ok", description: "", components: [{ type: 10, content: "Body" }] }],
        },
      ]),
      makeComponentMsg([
        {
          type: 24,
          items: [
            {
              label: "Ok",
              description: "a".repeat(101),
              components: [{ type: 10, content: "Body" }],
            },
          ],
        },
      ]),
      makeComponentMsg([{ type: 24, items: [{ label: "Empty", components: [] }] }]),
      makeComponentMsg([{ type: 24, items: [] }]),
      makeComponentMsg([
        {
          type: 24,
          items: Array.from({ length: 11 }, (_, i) => ({
            label: `Item ${i}`,
            components: [{ type: 10, content: "Body" }],
          })),
        },
      ]),
      makeComponentMsg([
        {
          type: 9,
          components: [{ type: 10, content: "Card" }],
          accessory: {
            type: 11,
            size: 5,
            media: { url: "https://cdn.discordapp.com/attachments/1/2/a.webp" },
          },
        },
      ]),
      makeComponentMsg([
        {
          type: 9,
          components: [{ type: 10, content: "Card" }],
          accessory: {
            type: 11,
            size: -1,
            media: { url: "https://cdn.discordapp.com/attachments/1/2/a.webp" },
          },
        },
      ]),
      makeColorModal(-1),
      makeColorModal(0x1000000),
    ];

    await Promise.all(invalidPayloads.map(assertDecodeRejectsEquivalently));
  });

  test("decodes and encodes nullable embed media and metadata fields equivalently to Schema", async () => {
    const nullableEmbedWire = {
      type: "rich",
      author: { name: "Monitor", url: null, icon_url: null, proxy_icon_url: null },
      footer: { text: "Footer", icon_url: null, proxy_icon_url: null },
      provider: { name: "Example", url: null },
      image: {
        url: "https://cdn.discordapp.com/attachments/1/2/img.png",
        proxy_url: null,
        height: null,
        width: null,
        content_type: null,
        placeholder: null,
        placeholder_version: null,
        description: null,
        flags: null,
      },
      thumbnail: {
        url: "https://cdn.discordapp.com/attachments/1/2/thumb.png",
        description: null,
      },
      video: {
        url: null,
        description: null,
      },
    };

    const json = JSON.stringify({
      id: "900000000000000001",
      application_id: "920000000000000001",
      type: InteractionType.enums.MessageComponent,
      token: "nullable-embed-token",
      version: 1,
      data: { custom_id: "btn:nullable-embed", component_type: 2 },
      message: {
        id: "300000000000000001",
        channel_id: "200000000000000001",
        author: sampleUserWire,
        content: "",
        timestamp: "2026-01-01T00:00:00.000Z",
        edited_timestamp: null,
        tts: false,
        mention_everyone: false,
        mentions: [],
        mention_roles: [],
        attachments: [],
        embeds: [nullableEmbedWire],
        pinned: false,
        type: 0,
        message_snapshots: [
          {
            message: {
              type: 0,
              content: "",
              embeds: [nullableEmbedWire],
              timestamp: "2026-01-01T00:00:00.000Z",
            },
          },
        ],
      },
    });

    await assertDecodeEquivalent(json);

    await assertEncodeEquivalent({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: {
        embeds: [
          {
            author: { name: "Monitor", url: null, iconUrl: null, proxyIconUrl: null },
            footer: { text: "Footer", iconUrl: null, proxyIconUrl: null },
            provider: { name: "Example", url: null },
            image: {
              url: "https://cdn.discordapp.com/attachments/1/2/img.png",
              proxyUrl: null,
              height: null,
              width: null,
              contentType: null,
              placeholder: null,
              placeholderVersion: null,
              description: null,
              flags: null,
            },
          },
        ],
      },
    });
  });
});
