/**
 * Support Ticket Bot — Private Threads + Role Ping + In-Memory Transcript + 24h Auto-Close Queue
 *
 * Demonstrates:
 * - Creating a private ticket thread (`rest.channels.startThread`), adding the opener
 *   (`rest.channels.addThreadMember`), and pinging the Support role (`<@&SUPPORT_ROLE_ID>`)
 * - Recording every message sent inside open ticket threads into an in-memory `Ref` transcript
 * - Scheduling a 24-hour auto-close via an in-memory `Queue` + background worker fiber
 * - Closing manually via button or `/ticket close`, uploading the transcript `.txt`, and locking the thread
 *
 * Required env:
 * - `DISCORD_TOKEN`
 * - `SUPPORT_ROLE_ID` (snowflake of the role to ping when a ticket opens)
 */
import {
  Clock,
  Config,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Queue,
  Ref,
  Schema,
} from "effect";
import {
  ChannelId,
  ChannelOps,
  Component,
  Components,
  DiscordClient,
  DiscordGateway,
  DiscordRest,
  EmbedBuilder,
  GatewayIntentBitSet,
  handleGatewayInteractions,
  InteractionResponse,
  InteractionRouter,
  MessageBuilder,
  RoleId,
  SlashCommand,
  SlashSubcommand,
  syncRouterGlobal,
  type UserId,
} from "effecord";

const AUTO_CLOSE_MS = Duration.toMillis(Duration.hours(24));
const PRIVATE_THREAD_TYPE = 12 as const;

const CloseCustomIdSchema = Schema.Struct({
  prefix: Schema.Literal("ticket"),
  action: Schema.Literal("close"),
  threadId: ChannelId,
});

const decodeCloseCustomId = Schema.decodeUnknownOption(CloseCustomIdSchema);

const parseCloseCustomId = (customId: string) => {
  const [prefix, action, threadId, ...rest] = customId.split(":");

  return rest.length === 0 ? decodeCloseCustomId({ prefix, action, threadId }) : Option.none();
};

interface TranscriptEntry {
  readonly timestampIso: string;
  readonly authorTag: string;
  readonly content: string;
}

interface TicketRecord {
  readonly threadId: ChannelId;
  readonly openerId: UserId;
  readonly topic: string;
  readonly openedAtMs: number;
  readonly autoCloseAtMs: number;
  readonly transcript: ReadonlyArray<TranscriptEntry>;
}

interface AutoCloseJob {
  readonly threadId: ChannelId;
  readonly closeAtMs: number;
}

interface TicketStoreService {
  readonly open: (record: TicketRecord) => Effect.Effect<void>;
  readonly get: (threadId: ChannelId) => Effect.Effect<Option.Option<TicketRecord>>;
  readonly appendMessage: (threadId: ChannelId, entry: TranscriptEntry) => Effect.Effect<void>;
  readonly remove: (threadId: ChannelId) => Effect.Effect<Option.Option<TicketRecord>>;
  readonly enqueueAutoClose: (job: AutoCloseJob) => Effect.Effect<boolean>;
  readonly takeAutoClose: Effect.Effect<AutoCloseJob>;
}

class TicketStore extends Context.Service<TicketStore, TicketStoreService>()(
  "example/TicketStore",
) {
  static readonly layer = Layer.effect(
    TicketStore,
    Effect.gen(function* () {
      const tickets = yield* Ref.make<ReadonlyMap<ChannelId, TicketRecord>>(new Map());
      const closeQueue = yield* Queue.unbounded<AutoCloseJob>();

      const open: TicketStoreService["open"] = (record) =>
        Ref.update(tickets, (map) => new Map(map).set(record.threadId, record));

      const get: TicketStoreService["get"] = (threadId) =>
        Ref.get(tickets).pipe(Effect.map((map) => Option.fromUndefinedOr(map.get(threadId))));

      const appendMessage: TicketStoreService["appendMessage"] = (threadId, entry) =>
        Ref.update(tickets, (map) => {
          const current = map.get(threadId);

          if (current === undefined) {
            return map;
          }

          return new Map(map).set(threadId, {
            ...current,
            transcript: [...current.transcript, entry],
          });
        });

      const remove: TicketStoreService["remove"] = (threadId) =>
        Ref.modify(tickets, (map) => {
          const current = map.get(threadId);

          if (current === undefined) {
            return [Option.none(), map] as const;
          }

          const next = new Map(map);
          next.delete(threadId);

          return [Option.some(current), next] as const;
        });

      return {
        open,
        get,
        appendMessage,
        remove,
        enqueueAutoClose: (job) => Queue.offer(closeQueue, job),
        takeAutoClose: Queue.take(closeQueue),
      };
    }),
  );
}

const formatTranscript = (ticket: TicketRecord): string => {
  const header = [
    `Ticket Thread: ${ticket.threadId}`,
    `Opener: ${ticket.openerId}`,
    `Topic: ${ticket.topic}`,
    `Messages Logged: ${ticket.transcript.length}`,
    "---",
  ];

  const lines = ticket.transcript.map(
    (entry) => `[${entry.timestampIso}] ${entry.authorTag}: ${entry.content}`,
  );

  return `${[...header, ...lines].join("\n")}\n`;
};

const closeTicket = (threadId: ChannelId, reason: string) =>
  Effect.gen(function* () {
    const store = yield* TicketStore;
    const rest = yield* DiscordRest;
    const removed = yield* store.remove(threadId);

    if (Option.isNone(removed)) {
      return false;
    }

    const ticket = removed.value;

    const summary = MessageBuilder.content(`Ticket closed (${reason}). Transcript attached:`).file({
      filename: `transcript-${threadId}.txt`,
      data: formatTranscript(ticket),
      contentType: "text/plain",
    });

    yield* ChannelOps.say(threadId, summary);

    yield* rest.channels.editThread({
      channelId: threadId,
      body: { archived: true, locked: true },
      reason,
    });

    return true;
  });

const supportRoleId = await Effect.runPromise(
  Effect.gen(function* () {
    const raw = yield* Config.String("SUPPORT_ROLE_ID");

    return yield* Schema.decodeEffect(RoleId)(raw);
  }),
);

const ticketCommand = SlashCommand.guild("ticket", "Open or close a support ticket")
  .subcommand(
    SlashSubcommand.make("open", "Create a private support ticket thread")
      .string("topic", "Brief summary of your issue", { required: true })
      .handle((ctx, options) =>
        Effect.gen(function* () {
          const rest = yield* DiscordRest;
          const store = yield* TicketStore;
          const nowMs = yield* Clock.currentTimeMillis;
          const autoCloseAtMs = nowMs + AUTO_CLOSE_MS;
          const autoCloseSec = Math.floor(autoCloseAtMs / 1_000);

          const thread = yield* rest.channels.startThread({
            channelId: ctx.channel.id,
            body: {
              name: `ticket-${ctx.user.username}`.slice(0, 100),
              type: PRIVATE_THREAD_TYPE,
              autoArchiveDuration: 1_440,
              invitable: false,
            },
            reason: `Support ticket opened by ${ctx.user.username}`,
          });

          yield* rest.channels.addThreadMember({
            threadId: thread.id,
            userId: ctx.user.id,
          });

          yield* store.open({
            threadId: thread.id,
            openerId: ctx.user.id,
            topic: options.topic,
            openedAtMs: nowMs,
            autoCloseAtMs,
            transcript: [],
          });

          yield* store.enqueueAutoClose({
            threadId: thread.id,
            closeAtMs: autoCloseAtMs,
          });

          const welcome = MessageBuilder.content(
            `<@&${supportRoleId}> — new ticket from <@${ctx.user.id}>`,
          )
            .embed(
              EmbedBuilder.make({
                title: `Support Ticket — ${options.topic}`,
                description: `Auto-closes <t:${autoCloseSec}:R> unless closed earlier.`,
                color: 0x5865f2,
              }),
            )
            .button(
              Components.dangerButton({
                customId: `ticket:close:${thread.id}`,
                label: "Close Ticket",
              }),
            );

          yield* ChannelOps.say(thread.id, welcome);

          // Ephemeral reply keeps the public support channel clean.
          return InteractionResponse.ephemeral(`Ticket opened: <#${thread.id}>`);
        }),
      ),
  )
  .subcommand(
    SlashSubcommand.make("close", "Close the current ticket thread").handle((ctx) =>
      Effect.gen(function* () {
        const closed = yield* closeTicket(ctx.channel.id, `Closed by ${ctx.user.username}`);

        return InteractionResponse.ephemeral(
          closed ? "Ticket closed and archived." : "This channel is not an active ticket thread.",
        );
      }),
    ),
  );

const closeTicketButton = Component.button(
  (customId) => customId.startsWith("ticket:close:"),
  (ctx) =>
    Effect.gen(function* () {
      const parsed = parseCloseCustomId(ctx.data.customId);

      if (Option.isNone(parsed)) {
        return InteractionResponse.ephemeral("Invalid ticket close button.");
      }

      const actor = Option.match(ctx.user, {
        onNone: () => "unknown user",
        onSome: (user) => user.username,
      });

      const closed = yield* closeTicket(parsed.value.threadId, `Closed via button by ${actor}`);

      if (!closed) {
        return InteractionResponse.ephemeral("This ticket is already closed.");
      }

      return InteractionResponse.update({
        content: `Ticket closed by **${actor}**.`,
        components: [
          Components.actionRow({
            components: [
              Components.secondaryButton({
                customId: `ticket:closed:${parsed.value.threadId}`,
                label: "Closed",
                disabled: true,
              }),
            ],
          }),
        ],
      });
    }),
);

const router = InteractionRouter.make({
  commands: [ticketCommand.build()],
  components: [closeTicketButton],
});

const bot = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;
  const store = yield* TicketStore;

  const syncOnReady = gateway.handleEvent("Ready", ({ data: ready }) =>
    syncRouterGlobal(router, ready.application.id).pipe(
      Effect.catch((error) => Effect.logError("Failed to sync ticket commands", error)),
    ),
  );

  // Record every non-bot message posted inside an active ticket thread.
  const logTicketMessages = gateway.handleEvent("MessageCreate", ({ data: msg }) =>
    Effect.gen(function* () {
      if (msg.author.bot === true) {
        return;
      }

      const nowMs = yield* Clock.currentTimeMillis;

      yield* store.appendMessage(msg.channelId, {
        timestampIso: new Date(nowMs).toISOString(),
        authorTag: msg.author.username,
        content: msg.content.length > 0 ? msg.content : "(attachment/embed)",
      });
    }),
  );

  // Background queue worker: sleeps until each ticket's 24h deadline and closes it if still open.
  const autoCloseWorker = Effect.forever(
    Effect.gen(function* () {
      const job = yield* store.takeAutoClose;
      const nowMs = yield* Clock.currentTimeMillis;
      const remainingMs = Math.max(0, job.closeAtMs - nowMs);

      yield* Effect.sleep(Duration.millis(remainingMs));

      yield* closeTicket(job.threadId, "Auto-closed after 24 hours").pipe(
        Effect.catch((error) =>
          Effect.logError("Failed to auto-close ticket", {
            threadId: job.threadId,
            error,
          }),
        ),
      );
    }),
  );

  yield* Effect.all(
    [syncOnReady, logTicketMessages, autoCloseWorker, handleGatewayInteractions(router)],
    {
      concurrency: "unbounded",
    },
  );
});

await DiscordClient.run(bot.pipe(Effect.provide(TicketStore.layer)), {
  intents: GatewayIntentBitSet.of("Guilds", "GuildMessages", "MessageContent"),
});
