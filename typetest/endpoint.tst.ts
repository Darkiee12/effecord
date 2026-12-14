import { type Effect, type Pipeable, Schema } from "effect";
import type { HttpBody } from "effect/http";
import { describe, expect, test } from "tstyche";

import { type BoundEndpoint, Endpoint, type RestExecutionError } from "#rest";
import { RateLimit, Route } from "#rest/types";

describe("Endpoint named interface and BoundEndpoint inference", () => {
  const staticRoute = Route.named("TestStatic", {
    params: Schema.Struct({}),
    path: "/users/@me",
    rateLimit: RateLimit.none(),
  });

  const paramRoute = Route.named("TestParam", {
    params: Schema.Struct({ channelId: Schema.String }),
    path: "/channels/{channelId}",
    rateLimit: RateLimit.major("channelId"),
  });

  const ResponseModel = Schema.Struct({ id: Schema.String });
  const QueryModel = Schema.Struct({ limit: Schema.optional(Schema.Finite) });
  const BodyModel = Schema.Struct({ name: Schema.String });

  test("preserves Pipeable Endpoint interface across static, optional, and required modes", () => {
    const zeroEp = Endpoint.getStatic(staticRoute).pipe(Endpoint.withResponse(ResponseModel));

    const optionalEp = Endpoint.getStatic(staticRoute).pipe(
      Endpoint.withQuery(QueryModel),
      Endpoint.withResponse(ResponseModel),
    );

    const requiredEp = Endpoint.patch(paramRoute).pipe(
      Endpoint.withBody(BodyModel),
      Endpoint.withResponse(ResponseModel),
    );

    expect(zeroEp).type.toBeAssignableTo<Pipeable.Pipeable>();
    expect(optionalEp).type.toBeAssignableTo<Pipeable.Pipeable>();
    expect(requiredEp).type.toBeAssignableTo<Pipeable.Pipeable>();

    type ZeroBound = BoundEndpoint<typeof zeroEp>;

    type OptionalBound = BoundEndpoint<typeof optionalEp>;

    type RequiredBound = BoundEndpoint<typeof requiredEp>;

    expect<ZeroBound>().type.toBe<
      Effect.Effect<{ readonly id: string }, RestExecutionError | Schema.SchemaError>
    >();

    expect<OptionalBound>().type.toBeCallableWith();
    expect<OptionalBound>().type.toBeCallableWith({ query: { limit: 10 } });
    expect<ReturnType<OptionalBound>>().type.toBe<
      Effect.Effect<{ readonly id: string }, RestExecutionError | Schema.SchemaError>
    >();

    expect<RequiredBound>().type.toBe<
      (
        input: { readonly channelId: string } & { readonly body: { readonly name: string } },
      ) => Effect.Effect<
        { readonly id: string },
        RestExecutionError | Schema.SchemaError | HttpBody.HttpBodyError
      >
    >();
    expect<RequiredBound>().type.not.toBeCallableWith({ channelId: "1" });
  });
});
