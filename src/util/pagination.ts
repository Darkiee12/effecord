/**
 * Lazy Effect `Stream` paginators for cursor-paginated Discord REST endpoints
 * (channel messages, guild members, guild bans, audit log entries, reactions,
 * and archived threads).
 *
 * Each paginator requires `DiscordRest` in the Stream environment and surfaces
 * REST/HTTP/Schema failures in the Stream's typed error channel (`DiscordApiError`,
 * `HttpClientError`, `Schema.SchemaError`) rather than throwing.
 *
 * @see https://discord.com/developers/docs/resources/message#get-channel-messages
 * @module
 */
import { Array as Arr, type DateTime, Effect, Option, Order, Result, Stream } from "effect";

import type { AuditLogEntry, AuditLogEntryId, AuditLogEvent } from "#model/audit-log";
import { type Channel, type ChannelId, isThreadChannel } from "#model/channel";
import type { GuildBan, GuildId, GuildMember } from "#model/guild";
import type { Message, MessageId } from "#model/message";
import type { User, UserId } from "#model/user";
import {
  type CurrentUserGuild,
  DiscordRest,
  type GetGuildAuditLogQuery,
  type ListArchivedThreadsQuery,
  type ListChannelMessagesQuery,
  type ListCurrentUserGuildsQuery,
  type ListGuildBansQuery,
  type ListGuildMembersQuery,
  type ListJoinedPrivateThreadsQuery,
  type ListReactionsQuery,
  MessagePagination,
  type ReactionEmoji,
  type ReactionType,
} from "#rest";

const DEFAULT_MESSAGES_LIMIT = 100;
const DEFAULT_MEMBERS_LIMIT = 1_000;
const DEFAULT_BANS_LIMIT = 1_000;
const DEFAULT_AUDIT_LOG_LIMIT = 100;
const DEFAULT_REACTIONS_LIMIT = 100;
const DEFAULT_CURRENT_USER_GUILDS_LIMIT = 200;

/**
 * Common pagination controls shared across Discord REST stream paginators.
 */
export interface PaginationControls {
  /** Page size requested per REST call. */
  readonly limit?: number;
  /** Maximum number of REST page fetches before terminating. */
  readonly maxPages?: number;
  /** Maximum total items emitted before terminating. */
  readonly maxItems?: number;
}

/**
 * Mutually exclusive `before` / `after` cursor options.
 */
export type CursorDirectionOptions<Id> =
  | { readonly before?: Id; readonly after?: never }
  | { readonly before?: never; readonly after?: Id };

interface CursorPage<Item, Cursor> {
  readonly items: ReadonlyArray<Item>;
  readonly nextCursor: Option.Option<Cursor>;
}

const stopPage = <Item>(items: ReadonlyArray<Item>): CursorPage<Item, never> => ({
  items,
  nextCursor: Option.none(),
});

interface PageState<Cursor> {
  readonly cursor: Option.Option<Cursor>;
  readonly pagesRemaining: Option.Option<number>;
  readonly itemsRemaining: Option.Option<number>;
}

const paginateCursor = <Item, Cursor, E>(
  controls: PaginationControls,
  initialCursor: Option.Option<Cursor>,
  fetchPage: (
    rest: DiscordRest["Service"],
    cursor: Option.Option<Cursor>,
  ) => Effect.Effect<CursorPage<Item, Cursor>, E>,
): Stream.Stream<Item, E, DiscordRest> => {
  const maxPages = Option.fromUndefinedOr(controls.maxPages);
  const maxItems = Option.fromUndefinedOr(controls.maxItems);

  if (
    Option.exists(maxPages, (count) => count <= 0) ||
    Option.exists(maxItems, (count) => count <= 0)
  ) {
    return Stream.empty;
  }

  const initialState: PageState<Cursor> = {
    cursor: initialCursor,
    pagesRemaining: maxPages,
    itemsRemaining: maxItems,
  };

  return Stream.unwrap(
    Effect.map(DiscordRest, (rest) =>
      Stream.paginate(initialState, (state) =>
        Effect.map(fetchPage(rest, state.cursor), (page) => {
          const emittedItems = Option.match(state.itemsRemaining, {
            onNone: () => page.items,
            onSome: (remaining) =>
              page.items.length > remaining ? page.items.slice(0, remaining) : page.items,
          });

          const nextItemsRemaining = Option.map(
            state.itemsRemaining,
            (remaining) => remaining - emittedItems.length,
          );

          const nextPagesRemaining = Option.map(state.pagesRemaining, (remaining) => remaining - 1);

          const hasRemainingItems = Option.match(nextItemsRemaining, {
            onNone: () => true,
            onSome: (remaining) => remaining > 0,
          });

          const hasRemainingPages = Option.match(nextPagesRemaining, {
            onNone: () => true,
            onSome: (remaining) => remaining > 0,
          });

          const nextState =
            hasRemainingItems && hasRemainingPages
              ? Option.map(page.nextCursor, (cursor) => ({
                  cursor: Option.some(cursor),
                  pagesRemaining: nextPagesRemaining,
                  itemsRemaining: nextItemsRemaining,
                }))
              : Option.none<PageState<Cursor>>();

          return [emittedItems, nextState] as const;
        }),
      ),
    ),
  );
};

const isEndOfCursorPage = <T>(items: ReadonlyArray<T>, pageLimit: number): boolean =>
  items.length === 0 || items.length < pageLimit;

const pickMinId = <Id extends bigint>(ids: Arr.NonEmptyReadonlyArray<Id>): Id =>
  Arr.min<Id>(Order.BigInt)(ids);

const pickMaxId = <Id extends bigint>(ids: Arr.NonEmptyReadonlyArray<Id>): Id =>
  Arr.max<Id>(Order.BigInt)(ids);

const boundaryId = <Item, Id extends bigint>(
  items: ReadonlyArray<Item>,
  pickId: (item: Item) => Option.Option<Id>,
  select: (ids: Arr.NonEmptyReadonlyArray<Id>) => Id,
): Option.Option<Id> => {
  const ids = Arr.filterMap(items, (item) =>
    Option.match(pickId(item), {
      onNone: () => Result.failVoid,
      onSome: Result.succeed,
    }),
  );

  return Arr.isReadonlyArrayNonEmpty(ids) ? Option.some(select(ids)) : Option.none();
};

/**
 * Options for {@link paginateChannelMessages}.
 */
export type PaginateChannelMessagesOptions = PaginationControls &
  CursorDirectionOptions<MessageId> & {
    readonly channelId: ChannelId;
  };

/**
 * Stream messages in a channel via cursor pagination over `rest.messages.list`,
 * defaulting to backward (`before`) pagination and page size `100`.
 */
export const paginateChannelMessages = (
  options: PaginateChannelMessagesOptions,
): Stream.Stream<
  Message,
  Effect.Error<ReturnType<DiscordRest["Service"]["messages"]["list"]>>,
  DiscordRest
> => {
  const pageLimit = Option.getOrElse(
    Option.fromUndefinedOr(options.limit),
    () => DEFAULT_MESSAGES_LIMIT,
  );

  const afterCursor = Option.fromUndefinedOr(options.after);
  const beforeCursor = Option.fromUndefinedOr(options.before);
  const direction = Option.isSome(afterCursor) ? ("after" as const) : ("before" as const);

  const initialCursor: Option.Option<MessagePagination> = Option.match(afterCursor, {
    onSome: (id) => Option.some(MessagePagination.After({ id })),
    onNone: () => Option.map(beforeCursor, (id) => MessagePagination.Before({ id })),
  });

  return paginateCursor(options, initialCursor, (rest, cursor) => {
    const query: ListChannelMessagesQuery = Option.match(cursor, {
      onNone: () => ({ limit: pageLimit }),
      onSome: (pagination) => ({ limit: pageLimit, pagination }),
    });

    return Effect.map(rest.messages.list({ channelId: options.channelId, query }), (messages) => {
      if (isEndOfCursorPage(messages, pageLimit)) {
        return stopPage(messages);
      }

      const nextCursor =
        direction === "after"
          ? Option.map(
              boundaryId(messages, (message) => Option.some(message.id), pickMaxId),
              (id) => MessagePagination.After({ id }),
            )
          : Option.map(
              boundaryId(messages, (message) => Option.some(message.id), pickMinId),
              (id) => MessagePagination.Before({ id }),
            );

      return { items: messages, nextCursor };
    });
  });
};

/**
 * Options for {@link paginateGuildMembers}.
 */
export interface PaginateGuildMembersOptions extends PaginationControls {
  readonly guildId: GuildId;
  readonly after?: UserId;
}

/**
 * Stream guild members via forward (`after`) cursor pagination over `rest.members.list`,
 * defaulting to page size `1000` (since Discord defaults raw `/members` requests to `1`).
 */
export const paginateGuildMembers = (
  options: PaginateGuildMembersOptions,
): Stream.Stream<
  GuildMember,
  Effect.Error<ReturnType<DiscordRest["Service"]["members"]["list"]>>,
  DiscordRest
> => {
  const pageLimit = Option.getOrElse(
    Option.fromUndefinedOr(options.limit),
    () => DEFAULT_MEMBERS_LIMIT,
  );

  return paginateCursor(options, Option.fromUndefinedOr(options.after), (rest, cursor) => {
    const query: ListGuildMembersQuery = Option.match(cursor, {
      onNone: () => ({ limit: pageLimit }),
      onSome: (after) => ({ limit: pageLimit, after }),
    });

    return Effect.map(rest.members.list({ guildId: options.guildId, query }), (members) => {
      if (isEndOfCursorPage(members, pageLimit)) {
        return stopPage(members);
      }

      const nextCursor = boundaryId(
        members,
        (member) => Option.map(Option.fromUndefinedOr(member.user), (user) => user.id),
        pickMaxId,
      );

      return { items: members, nextCursor };
    });
  });
};

/**
 * Options for {@link paginateGuildBans}.
 */
export type PaginateGuildBansOptions = PaginationControls &
  CursorDirectionOptions<UserId> & {
    readonly guildId: GuildId;
  };

/**
 * Stream guild bans via cursor pagination over `rest.bans.list`, defaulting to
 * ascending (`after`) order and page size `1000`.
 */
export const paginateGuildBans = (
  options: PaginateGuildBansOptions,
): Stream.Stream<
  GuildBan,
  Effect.Error<ReturnType<DiscordRest["Service"]["bans"]["list"]>>,
  DiscordRest
> => {
  const pageLimit = Option.getOrElse(
    Option.fromUndefinedOr(options.limit),
    () => DEFAULT_BANS_LIMIT,
  );

  const beforeCursor = Option.fromUndefinedOr(options.before);
  const afterCursor = Option.fromUndefinedOr(options.after);
  const direction = Option.isSome(beforeCursor) ? ("before" as const) : ("after" as const);
  const initialCursor = Option.isSome(beforeCursor) ? beforeCursor : afterCursor;

  return paginateCursor(options, initialCursor, (rest, cursor) => {
    const query: ListGuildBansQuery = Option.match(cursor, {
      onNone: () => ({ limit: pageLimit }),
      onSome: (id) =>
        direction === "before" ? { limit: pageLimit, before: id } : { limit: pageLimit, after: id },
    });

    return Effect.map(rest.bans.list({ guildId: options.guildId, query }), (bans) => {
      if (isEndOfCursorPage(bans, pageLimit)) {
        return stopPage(bans);
      }

      const nextCursor = boundaryId(
        bans,
        (ban) => Option.some(ban.user.id),
        direction === "before" ? pickMinId : pickMaxId,
      );

      return { items: bans, nextCursor };
    });
  });
};

/**
 * Options for {@link paginateAuditLog}.
 */
export type PaginateAuditLogOptions = PaginationControls &
  CursorDirectionOptions<AuditLogEntryId> & {
    readonly guildId: GuildId;
    readonly userId?: UserId;
    readonly actionType?: AuditLogEvent;
  };

interface MutableAuditLogQuery {
  limit: number;
  userId?: UserId;
  actionType?: AuditLogEvent;
  before?: AuditLogEntryId;
  after?: AuditLogEntryId;
}

/**
 * Stream guild audit log entries via cursor pagination over `rest.guilds.getAuditLog`,
 * defaulting to newest-first (`before`) pagination and page size `100`.
 */
export const paginateAuditLog = (
  options: PaginateAuditLogOptions,
): Stream.Stream<
  AuditLogEntry,
  Effect.Error<ReturnType<DiscordRest["Service"]["guilds"]["getAuditLog"]>>,
  DiscordRest
> => {
  const pageLimit = Option.getOrElse(
    Option.fromUndefinedOr(options.limit),
    () => DEFAULT_AUDIT_LOG_LIMIT,
  );

  const afterCursor = Option.fromUndefinedOr(options.after);
  const beforeCursor = Option.fromUndefinedOr(options.before);
  const userIdFilter = Option.fromUndefinedOr(options.userId);
  const actionTypeFilter = Option.fromUndefinedOr(options.actionType);
  const direction = Option.isSome(afterCursor) ? ("after" as const) : ("before" as const);
  const initialCursor = Option.isSome(afterCursor) ? afterCursor : beforeCursor;

  return paginateCursor(options, initialCursor, (rest, cursor) => {
    const draft: MutableAuditLogQuery = { limit: pageLimit };

    if (Option.isSome(userIdFilter)) {
      draft.userId = userIdFilter.value;
    }

    if (Option.isSome(actionTypeFilter)) {
      draft.actionType = actionTypeFilter.value;
    }

    if (Option.isSome(cursor)) {
      if (direction === "after") {
        draft.after = cursor.value;
      } else {
        draft.before = cursor.value;
      }
    }

    const query: GetGuildAuditLogQuery = draft;

    return Effect.map(rest.guilds.getAuditLog({ guildId: options.guildId, query }), (auditLog) => {
      const entries = auditLog.auditLogEntries;

      if (isEndOfCursorPage(entries, pageLimit)) {
        return stopPage(entries);
      }

      const nextCursor = boundaryId(
        entries,
        (entry) => Option.some(entry.id),
        direction === "after" ? pickMaxId : pickMinId,
      );

      return { items: entries, nextCursor };
    });
  });
};

/**
 * Options for {@link paginateReactions}.
 */
export interface PaginateReactionsOptions extends PaginationControls {
  readonly channelId: ChannelId;
  readonly messageId: MessageId;
  readonly emoji: ReactionEmoji;
  readonly type?: ReactionType;
  readonly after?: UserId;
}

interface MutableReactionsQuery {
  limit: number;
  type?: ReactionType;
  after?: UserId;
}

/**
 * Stream users who reacted to a message via forward (`after`) cursor pagination
 * over `rest.messages.listReactions`, defaulting to page size `100`.
 */
export const paginateReactions = (
  options: PaginateReactionsOptions,
): Stream.Stream<
  User,
  Effect.Error<ReturnType<DiscordRest["Service"]["messages"]["listReactions"]>>,
  DiscordRest
> => {
  const pageLimit = Option.getOrElse(
    Option.fromUndefinedOr(options.limit),
    () => DEFAULT_REACTIONS_LIMIT,
  );

  const reactionType = Option.fromUndefinedOr(options.type);

  return paginateCursor(options, Option.fromUndefinedOr(options.after), (rest, cursor) => {
    const draft: MutableReactionsQuery = { limit: pageLimit };

    if (Option.isSome(reactionType)) {
      draft.type = reactionType.value;
    }

    if (Option.isSome(cursor)) {
      draft.after = cursor.value;
    }

    const query: ListReactionsQuery = draft;

    return Effect.map(
      rest.messages.listReactions({
        channelId: options.channelId,
        messageId: options.messageId,
        emoji: options.emoji,
        query,
      }),
      (users) => {
        if (isEndOfCursorPage(users, pageLimit)) {
          return stopPage(users);
        }

        const nextCursor = boundaryId(users, (user) => Option.some(user.id), pickMaxId);

        return { items: users, nextCursor };
      },
    );
  });
};

/**
 * Options for {@link paginateArchivedThreads}.
 */
export type PaginateArchivedThreadsOptions =
  | (PaginationControls & {
      readonly channelId: ChannelId;
      readonly type?: "public" | "private";
      readonly before?: DateTime.Utc;
    })
  | (PaginationControls & {
      readonly channelId: ChannelId;
      readonly type: "joinedPrivate";
      readonly before?: ChannelId;
    });

interface MutableArchivedThreadsQuery {
  limit?: number;
  before?: DateTime.Utc;
}

interface MutableJoinedPrivateThreadsQuery {
  limit?: number;
  before?: ChannelId;
}

type ArchivedThreadsError = Effect.Error<
  ReturnType<DiscordRest["Service"]["channels"]["listArchivedPublicThreads"]>
>;

/**
 * Stream archived threads in a channel (`"public"`, `"private"`, or `"joinedPrivate"`)
 * until `hasMore` is `false` or an empty page is returned.
 */
export const paginateArchivedThreads = (
  options: PaginateArchivedThreadsOptions,
): Stream.Stream<Channel, ArchivedThreadsError, DiscordRest> => {
  const limitOption = Option.fromUndefinedOr(options.limit);

  if (options.type === "joinedPrivate") {
    return paginateCursor(options, Option.fromUndefinedOr(options.before), (rest, cursor) => {
      const draft: MutableJoinedPrivateThreadsQuery = {};

      if (Option.isSome(limitOption)) {
        draft.limit = limitOption.value;
      }

      if (Option.isSome(cursor)) {
        draft.before = cursor.value;
      }

      const query: ListJoinedPrivateThreadsQuery = draft;

      return Effect.map(
        rest.channels.listJoinedPrivateThreads({ channelId: options.channelId, query }),
        (response) => {
          if (!response.hasMore || response.threads.length === 0) {
            return stopPage(response.threads);
          }

          const nextCursor = Option.map(Arr.last(response.threads), (thread) => thread.id);

          return { items: response.threads, nextCursor };
        },
      );
    });
  }

  const threadKind = Option.getOrElse(
    Option.fromUndefinedOr(options.type),
    () => "public" as const,
  );

  return paginateCursor(options, Option.fromUndefinedOr(options.before), (rest, cursor) => {
    const draft: MutableArchivedThreadsQuery = {};

    if (Option.isSome(limitOption)) {
      draft.limit = limitOption.value;
    }

    if (Option.isSome(cursor)) {
      draft.before = cursor.value;
    }

    const query: ListArchivedThreadsQuery = draft;

    const request =
      threadKind === "private"
        ? rest.channels.listArchivedPrivateThreads({ channelId: options.channelId, query })
        : rest.channels.listArchivedPublicThreads({ channelId: options.channelId, query });

    return Effect.map(request, (response) => {
      if (!response.hasMore || response.threads.length === 0) {
        return stopPage(response.threads);
      }

      const nextCursor = Arr.last(response.threads).pipe(
        Option.filter(isThreadChannel),
        Option.flatMap((thread) => Option.fromNullishOr(thread.threadMetadata)),
        Option.map((metadata) => metadata.archiveTimestamp),
      );

      return { items: response.threads, nextCursor };
    });
  });
};

/**
 * Options for {@link paginateCurrentUserGuilds}.
 */
export type PaginateCurrentUserGuildsOptions = PaginationControls &
  CursorDirectionOptions<GuildId> & {
    readonly withCounts?: boolean;
  };

interface MutableCurrentUserGuildsQuery {
  limit: number;
  before?: GuildId;
  after?: GuildId;
  withCounts?: boolean;
}

/**
 * Stream guilds the current user belongs to via cursor pagination over
 * `rest.users.listGuilds`, defaulting to forward (`after`) pagination and
 * page size `200`. Terminates only on an empty page since Discord may return
 * fewer than `limit` guilds on non-final pages.
 */
export const paginateCurrentUserGuilds = (
  options: PaginateCurrentUserGuildsOptions = {},
): Stream.Stream<
  CurrentUserGuild,
  Effect.Error<ReturnType<DiscordRest["Service"]["users"]["listGuilds"]>>,
  DiscordRest
> => {
  const pageLimit = Option.getOrElse(
    Option.fromUndefinedOr(options.limit),
    () => DEFAULT_CURRENT_USER_GUILDS_LIMIT,
  );

  const beforeCursor = Option.fromUndefinedOr(options.before);
  const afterCursor = Option.fromUndefinedOr(options.after);
  const withCounts = Option.fromUndefinedOr(options.withCounts);
  const direction = Option.isSome(beforeCursor) ? ("before" as const) : ("after" as const);
  const initialCursor = Option.isSome(beforeCursor) ? beforeCursor : afterCursor;

  return paginateCursor(options, initialCursor, (rest, cursor) => {
    const draft: MutableCurrentUserGuildsQuery = { limit: pageLimit };

    if (Option.isSome(withCounts)) {
      draft.withCounts = withCounts.value;
    }

    if (Option.isSome(cursor)) {
      if (direction === "before") {
        draft.before = cursor.value;
      } else {
        draft.after = cursor.value;
      }
    }

    const query: ListCurrentUserGuildsQuery = draft;

    return Effect.map(rest.users.listGuilds({ query }), (guilds) => {
      if (guilds.length === 0) {
        return stopPage(guilds);
      }

      const nextCursor = boundaryId(
        guilds,
        (guild) => Option.some(guild.id),
        direction === "before" ? pickMinId : pickMaxId,
      );

      return { items: guilds, nextCursor };
    });
  });
};
