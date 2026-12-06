import { describe, expect, it } from "bun:test";
import { Effect, Layer, Predicate, Redacted, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import { ApplicationId } from "#model/application";
import { GuildId } from "#model/guild";
import { Permission } from "#model/permission";
import { DiscordRest } from "#rest";
import { botInviteUrl, oauth2AuthorizeUrl } from "#util";

const appId = Schema.decodeSync(ApplicationId)("123456789012345678");
const guildId = Schema.decodeSync(GuildId)("987654321098765432");

describe("OAuth2 helpers and REST endpoints", () => {
  it("builds oauth2AuthorizeUrl and botInviteUrl with permissions and query params", () => {
    const invite = botInviteUrl({
      clientId: appId,
      permissions: Permission.of("SendMessages", "ViewChannel"),
      guildId,
      disableGuildSelect: true,
    });

    const parsed = new URL(invite);
    expect(parsed.origin + parsed.pathname).toBe("https://discord.com/oauth2/authorize");
    expect(parsed.searchParams.get("client_id")).toBe("123456789012345678");
    expect(parsed.searchParams.get("scope")).toBe("bot applications.commands");
    expect(parsed.searchParams.get("permissions")).toBe(
      Permission.of("SendMessages", "ViewChannel").bits.toString(),
    );
    expect(parsed.searchParams.get("guild_id")).toBe("987654321098765432");
    expect(parsed.searchParams.get("disable_guild_select")).toBe("true");

    const authUrl = oauth2AuthorizeUrl({
      clientId: appId,
      scopes: ["identify", "guilds"],
      responseType: "code",
      redirectUri: "https://example.com/callback",
      state: "csrf-123",
      prompt: "none",
      integrationType: 1,
    });

    const parsedAuth = new URL(authUrl);
    expect(parsedAuth.searchParams.get("scope")).toBe("identify guilds");
    expect(parsedAuth.searchParams.get("response_type")).toBe("code");
    expect(parsedAuth.searchParams.get("redirect_uri")).toBe("https://example.com/callback");
    expect(parsedAuth.searchParams.get("state")).toBe("csrf-123");
    expect(parsedAuth.searchParams.get("prompt")).toBe("none");
    expect(parsedAuth.searchParams.get("integration_type")).toBe("1");
  });

  it("exchanges and revokes OAuth2 tokens as unauthenticated form-urlencoded requests", async () => {
    const seen: Array<{
      readonly url: string;
      readonly authHeader: string | undefined;
      readonly contentType: string | undefined;
      readonly bodyText: string;
    }> = [];

    const mockHttp = HttpClient.make((request) =>
      Effect.sync(() => {
        const isUint8ArrayBody = Predicate.isTagged(request.body, "Uint8Array");
        const bodyText = isUint8ArrayBody ? new TextDecoder().decode(request.body.body) : "";
        const contentType = isUint8ArrayBody ? request.body.contentType : undefined;

        seen.push({
          url: request.url,
          authHeader: request.headers.authorization,
          contentType,
          bodyText,
        });

        if (request.url.endsWith("/oauth2/token")) {
          return HttpClientResponse.fromWeb(
            request,
            new Response(
              JSON.stringify({
                access_token: "secret-access-token",
                token_type: "Bearer",
                expires_in: 604800,
                refresh_token: "secret-refresh-token",
                scope: "identify guilds",
              }),
              {
                status: 200,
                headers: { "content-type": "application/json" },
              },
            ),
          );
        }

        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }),
    );

    const layer = DiscordRest.layer(Redacted.make("bot-token")).pipe(
      Layer.provide(Layer.succeed(HttpClient.HttpClient, mockHttp)),
    );

    const tokenResponse = await Effect.runPromise(
      Effect.gen(function* () {
        const rest = yield* DiscordRest;

        const exchanged = yield* rest.oauth2.exchangeToken({
          body: {
            clientId: appId,
            clientSecret: "client-secret",
            grantType: "authorization_code",
            code: "oauth-code-123",
            redirectUri: "https://example.com/callback",
          },
        });

        yield* rest.oauth2.revokeToken({
          body: {
            clientId: appId,
            clientSecret: "client-secret",
            token: Redacted.value(exchanged.accessToken),
            tokenTypeHint: "access_token",
          },
        });

        return exchanged;
      }).pipe(Effect.provide(layer)),
    );

    expect(Redacted.value(tokenResponse.accessToken)).toBe("secret-access-token");
    expect(
      tokenResponse.refreshToken !== undefined ? Redacted.value(tokenResponse.refreshToken) : "",
    ).toBe("secret-refresh-token");
    expect(tokenResponse.expiresIn).toBe(604800);
    expect(seen).toHaveLength(2);
    expect(seen[0]?.authHeader).toBeUndefined();
    expect(seen[0]?.contentType).toContain("application/x-www-form-urlencoded");
    expect(seen[0]?.bodyText).toContain("grant_type=authorization_code");
    expect(seen[0]?.bodyText).toContain("code=oauth-code-123");
    expect(seen[1]?.authHeader).toBeUndefined();
    expect(seen[1]?.bodyText).toContain("token_type_hint=access_token");
  });
});
