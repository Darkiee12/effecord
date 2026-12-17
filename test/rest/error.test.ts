import { describe, expect, test } from "bun:test";
import { Effect, Predicate } from "effect";

import { DiscordApiError, DiscordJsonErrorCode } from "#rest";

const makeApiError = (status: number, code?: number) =>
  new DiscordApiError({
    status,
    method: "GET",
    route: "/guilds/:guildId",
    body: code === undefined ? { message: "error" } : { code, message: "error" },
  });

describe("DiscordApiError predicates and DiscordJsonErrorCode", () => {
  test("narrows DiscordApiError with is, hasStatus, hasCode, and status shortcuts", () => {
    const unknownGuild404 = makeApiError(404, DiscordJsonErrorCode.UnknownGuild);
    const unknownGuild400 = makeApiError(400, DiscordJsonErrorCode.UnknownGuild);
    const missingPerms403 = makeApiError(403, DiscordJsonErrorCode.MissingPermissions);
    const unauthorized401 = makeApiError(401);
    const rateLimited429 = makeApiError(429);

    expect(DiscordApiError.is(unknownGuild404)).toBe(true);
    expect(DiscordApiError.is(new Error("nope"))).toBe(false);
    expect(DiscordApiError.is({ status: 404, body: { code: 10_004 } })).toBe(false);

    expect(DiscordApiError.isNotFound(unknownGuild404)).toBe(true);
    expect(DiscordApiError.isNotFound(unknownGuild400)).toBe(false);
    expect(DiscordApiError.isForbidden(missingPerms403)).toBe(true);
    expect(DiscordApiError.isUnauthorized(unauthorized401)).toBe(true);
    expect(DiscordApiError.isRateLimited(rateLimited429)).toBe(true);

    expect(DiscordApiError.hasStatus(404)(unknownGuild404)).toBe(true);
    expect(DiscordApiError.hasStatus(500)(unknownGuild404)).toBe(false);
    expect(DiscordApiError.hasCode(DiscordJsonErrorCode.UnknownGuild)(unknownGuild404)).toBe(true);
    expect(DiscordApiError.hasCode(DiscordJsonErrorCode.UnknownGuild)(unknownGuild400)).toBe(true);
    expect(DiscordApiError.hasCode(DiscordJsonErrorCode.UnknownChannel)(unknownGuild404)).toBe(
      false,
    );
    expect(DiscordApiError.hasCode(10_004)(unauthorized401)).toBe(false);
  });

  test("composes with Effect.catchIf and Predicate.or", async () => {
    const isGoneGuild = Predicate.or(
      DiscordApiError.isNotFound,
      DiscordApiError.hasCode(DiscordJsonErrorCode.UnknownGuild),
    );

    const recovered = await Effect.runPromise(
      Effect.fail(makeApiError(400, DiscordJsonErrorCode.UnknownGuild)).pipe(
        Effect.catchIf(isGoneGuild, (err) => Effect.succeed(`gone:${err.status}`)),
      ),
    );

    expect(recovered).toBe("gone:400");
  });
});
