import { Effect, Option, Schema } from "effect";
import { Headers } from "effect/http";

import {
  EmbedBuilder,
  MessageBuilder,
  ModalBuilder,
  actionRow,
  container,
  dangerButton,
  linkButton,
  primaryButton,
  section,
  selectOption,
  shortTextInput,
  smallSeparator,
  stringSelect,
  textDisplay,
  validateMessageComponents,
} from "#builders";
import { GuildId } from "#model/guild";
import { Permission, PermissionOverwrite, PermissionOverwriteType } from "#model/permission";
import { RoleId } from "#model/role";
import { UserId } from "#model/user";
import {
  makeWithOptions,
  type Permit,
  type RateLimitCoordinator,
} from "#rest/ratelimiter/coordinator";
import { parseRateLimitHeaders } from "#rest/ratelimiter/headers";
import type { Route } from "#rest/types";
import { computeChannelPermissions, type PermissionRole } from "#util";
import type { BenchSuite } from "../harness/runner";

const sampleHeaders = Headers.fromInput({
  "x-ratelimit-limit": "5",
  "x-ratelimit-remaining": "4",
  "x-ratelimit-reset": "1700000001.250",
  "x-ratelimit-reset-after": "1.250",
  "x-ratelimit-bucket": "a1b2c3d4e5f6",
  "x-ratelimit-scope": "user",
});

const makeBucketHeaders = (bucketId: string) =>
  parseRateLimitHeaders(
    Headers.fromInput({
      "x-ratelimit-limit": "100",
      "x-ratelimit-remaining": "99",
      "x-ratelimit-reset-after": "0.500",
      "x-ratelimit-bucket": bucketId,
      "x-ratelimit-scope": "user",
    }),
  );

const hotHeaders = makeBucketHeaders("bucket-hot");

function makeRoute(channelId: string): Route {
  return {
    _tag: `/channels/${channelId}/messages`,
    path: `/channels/${channelId}/messages`,
    pattern: "/channels/:channelId/messages",
    rateLimit: { kind: "Major", major: Option.some([channelId]), global: true },
  };
}

const hotRoute = makeRoute("200000000000000001");

function unwrapPermit(value: Option.Option<Permit>): Permit {
  if (Option.isNone(value)) {
    throw new Error("Expected permit");
  }

  return value.value;
}

async function runCoordinatorBenchmark(bucketCount: number): Promise<number> {
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const coordinator: RateLimitCoordinator = yield* makeWithOptions({
          globalLimit: 1_000_000,
          invalidRequestLimit: 9_999,
        });

        for (let i = 0; i < bucketCount; i += 1) {
          const r = makeRoute(String(200000000000000000n + BigInt(i + 1)));
          const p = unwrapPermit(yield* coordinator.acquire("POST", r));
          yield* coordinator.observe(p, makeBucketHeaders(`bucket-${i}`), 200);
        }

        for (let i = 0; i < 50; i += 1) {
          yield* coordinator.withPermit("POST", hotRoute, (p) =>
            coordinator.observe(unwrapPermit(p), hotHeaders, 200),
          );
        }

        return 50;
      }),
    ),
  );
}

const guildId = Schema.decodeSync(GuildId)("100000000000000001");
const everyoneRoleId = Schema.decodeSync(RoleId)("100000000000000001");
const ownerId = Schema.decodeSync(UserId)("300000000000000001");
const memberId = Schema.decodeSync(UserId)("300000000000000002");

const smallRoles: ReadonlyArray<PermissionRole> = [
  { id: everyoneRoleId, permissions: Permission.of("ViewChannel", "SendMessages") },
  ...Array.from({ length: 4 }, (_, i) => ({
    id: Schema.decodeSync(RoleId)(String(400000000000000001n + BigInt(i))),
    permissions: Permission.of("EmbedLinks", "AttachFiles"),
  })),
];

const smallMemberRoles = smallRoles.slice(1, 3).map((r) => r.id);

const smallOverwrites: ReadonlyArray<PermissionOverwrite> = [
  {
    id: everyoneRoleId,
    type: PermissionOverwriteType.enums.Role,
    allow: Permission.empty,
    deny: Permission.of("SendTtsMessages"),
  },
  {
    id: smallRoles[1]?.id ?? everyoneRoleId,
    type: PermissionOverwriteType.enums.Role,
    allow: Permission.of("ManageMessages"),
    deny: Permission.empty,
  },
  {
    id: memberId,
    type: PermissionOverwriteType.enums.Member,
    allow: Permission.of("AddReactions"),
    deny: Permission.empty,
  },
];

const largeRoles: ReadonlyArray<PermissionRole> = [
  { id: everyoneRoleId, permissions: Permission.of("ViewChannel", "SendMessages") },
  ...Array.from({ length: 99 }, (_, i) => ({
    id: Schema.decodeSync(RoleId)(String(410000000000000001n + BigInt(i))),
    permissions: Permission.of("EmbedLinks", "AttachFiles", "ReadMessageHistory"),
  })),
];

const largeMemberRoles = largeRoles.slice(1, 16).map((r) => r.id);

const largeOverwrites: ReadonlyArray<PermissionOverwrite> = [
  {
    id: everyoneRoleId,
    type: PermissionOverwriteType.enums.Role,
    allow: Permission.empty,
    deny: Permission.of("SendTtsMessages"),
  },
  ...largeRoles.slice(1, 49).map((r) => ({
    id: r.id,
    type: PermissionOverwriteType.enums.Role,
    allow: Permission.of("AddReactions"),
    deny: Permission.of("MentionEveryone"),
  })),
  {
    id: memberId,
    type: PermissionOverwriteType.enums.Member,
    allow: Permission.of("ManageMessages"),
    deny: Permission.empty,
  },
];

const samplePerms = Permission.of(
  "ViewChannel",
  "SendMessages",
  "EmbedLinks",
  "AttachFiles",
  "ReadMessageHistory",
  "AddReactions",
);

const buildComplexV2Tree = () => [
  container({
    accentColor: 0x5865f2,
    components: [
      section({
        accessory: linkButton({ url: "https://darkiee12.github.io/effecord/", label: "Docs" }),
        components: [
          textDisplay("### Deployment Status"),
          textDisplay("All 12 edge PoPs are healthy."),
        ],
      }),
      smallSeparator({ divider: true }),
      actionRow({
        components: [
          primaryButton({ customId: "b:1", label: "Deploy" }),
          primaryButton({ customId: "b:2", label: "Rollback" }),
          dangerButton({ customId: "b:3", label: "Drain" }),
        ],
      }),
      actionRow({
        components: [
          stringSelect({
            customId: "env",
            placeholder: "Select environment",
            options: [
              selectOption({ label: "Production", value: "prod", description: "Live traffic" }),
              selectOption({ label: "Staging", value: "staging" }),
              selectOption({ label: "Preview", value: "preview" }),
            ],
          }),
        ],
      }),
    ],
  }),
];

const prebuiltV2Tree = buildComplexV2Tree();

export const ratelimiterBuildersBenchSuite: BenchSuite = {
  name: "ratelimiter-builders",
  cases: [
    {
      kind: "sync",
      name: "ratelimit: parseRateLimitHeaders (6 headers)",
      fn: () => parseRateLimitHeaders(sampleHeaders),
    },
    {
      kind: "async",
      name: "ratelimit: 50x withPermit+observe (1 bucket)",
      warmupIters: 5,
      minSamples: 15,
      fn: () => runCoordinatorBenchmark(1),
    },
    {
      kind: "async",
      name: "ratelimit: 50x withPermit+observe (100 buckets)",
      warmupIters: 3,
      minSamples: 10,
      fn: () => runCoordinatorBenchmark(100),
    },
    {
      kind: "async",
      name: "ratelimit: 50x withPermit+observe (500 buckets)",
      warmupIters: 2,
      minSamples: 8,
      fn: () => runCoordinatorBenchmark(500),
    },
    {
      kind: "sync",
      name: "builder: EmbedBuilder minimal .build()",
      fn: () =>
        EmbedBuilder.make({
          title: "Status",
          description: "All systems operational.",
          color: 0x57f287,
        }).build(),
    },
    {
      kind: "sync",
      name: "builder: EmbedBuilder 25 fields + hex + Date .build()",
      fn: () => {
        const base = EmbedBuilder.make({
          title: "Cluster Report",
          description: "Detailed shard diagnostics",
          color: "#5865f2",
        })
          .author({ name: "Effecord Monitor" })
          .footer({ text: "Updated now" })
          .timestamp(new Date());

        const fields = Array.from({ length: 25 }, (_, i) => ({
          name: `Shard ${i}`,
          value: "42ms RTT",
          inline: true,
        }));

        return base.fields(fields).build();
      },
    },
    {
      kind: "sync",
      name: "builder: Components V2 tree construct",
      fn: () => buildComplexV2Tree(),
    },
    {
      kind: "sync",
      name: "builder: Components V2 validateMessageComponents",
      fn: () => validateMessageComponents(prebuiltV2Tree),
    },
    {
      kind: "sync",
      name: "builder: ModalBuilder 3 inputs .toResponse()",
      fn: () =>
        ModalBuilder.make({ customId: "feedback:v1", title: "Product Feedback" })
          .textDisplay("Tell us what worked well.")
          .textInput({ customId: "summary", label: "Summary", required: true })
          .label({
            label: "Component",
            component: shortTextInput({ customId: "area", placeholder: "builders" }),
          })
          .toResponse(),
    },
    {
      kind: "sync",
      name: "builder: MessageBuilder (2 embeds + 3 btns) .toCreateMessageBody()",
      fn: () =>
        MessageBuilder.content("Release ready")
          .embed(EmbedBuilder.make({ title: "Build", color: "#57f287" }))
          .embed(EmbedBuilder.make({ title: "Tests", color: "#5865f2" }))
          .button(primaryButton({ customId: "a", label: "A" }))
          .button(primaryButton({ customId: "b", label: "B" }))
          .button(dangerButton({ customId: "c", label: "C" }))
          .ephemeral()
          .toCreateMessageBody(),
    },
    {
      kind: "sync",
      name: "bitset: Permission.of (6 flags)",
      fn: () =>
        Permission.of(
          "ViewChannel",
          "SendMessages",
          "EmbedLinks",
          "AttachFiles",
          "ReadMessageHistory",
          "AddReactions",
        ),
    },
    {
      kind: "sync",
      name: "bitset: Permission.has + add + remove",
      fn: () =>
        samplePerms.has("SendMessages") &&
        samplePerms.add("ManageMessages").remove("AttachFiles").has("ManageMessages"),
    },
    {
      kind: "sync",
      name: "bitset: Permission.toArray (6 set flags)",
      fn: () => samplePerms.toArray(),
    },
    {
      kind: "sync",
      name: "perms: computeChannelPermissions (5 roles, 3 overwrites)",
      fn: () =>
        computeChannelPermissions({
          guildId,
          ownerId,
          userId: memberId,
          memberRoleIds: smallMemberRoles,
          roles: smallRoles,
          overwrites: smallOverwrites,
        }),
    },
    {
      kind: "sync",
      name: "perms: computeChannelPermissions (100 roles, 50 overwrites)",
      fn: () =>
        computeChannelPermissions({
          guildId,
          ownerId,
          userId: memberId,
          memberRoleIds: largeMemberRoles,
          roles: largeRoles,
          overwrites: largeOverwrites,
        }),
    },
  ],
};
