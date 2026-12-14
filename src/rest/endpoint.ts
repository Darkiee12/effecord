import { Array as Arr, Effect, Option, Pipeable, Schema, Struct } from "effect";
import type { HttpBody, UrlParams } from "effect/http";

import type { RestExecutor } from "./executor";
import { Request } from "./request";
import { type NamedRoute, Route, type RouteDefinition } from "./types";

export interface BodySchema extends Schema.Constraint {
  readonly EncodingServices: never;
}

export interface ResponseSchema extends Schema.Constraint {
  readonly DecodingServices: never;
}

export type QuerySchema = Schema.Encoder<UrlParams.Input>;

export type RestExecutionError = Effect.Error<ReturnType<RestExecutor["send"]>>;

export type EndpointMode = "zero" | "optional" | "required";

export type MultipartBuilder<B extends BodySchema, Upload> = (
  body: NoInfer<B["Type"]>,
  files: ReadonlyArray<Upload>,
) => Effect.Effect<FormData, Schema.SchemaError>;

export type FormDataBuilder<Body, E = Schema.SchemaError> = (
  body: Body,
) => Effect.Effect<FormData, E>;

type ParamsOf<R extends NamedRoute> = Schema.Schema.Type<R["params"]>;

type StaticRoute<R extends NamedRoute> = keyof ParamsOf<R> extends never ? R : never;

type ParameterizedRoute<R extends NamedRoute> = keyof ParamsOf<R> extends never ? never : R;

type AddOptionalMode<Mode extends EndpointMode> = {
  readonly zero: "optional";
  readonly optional: "optional";
  readonly required: "required";
}[Mode];

type MergeInput<Mode extends EndpointMode, Input, Extra> = {
  readonly zero: Extra;
  readonly optional: Input & Extra;
  readonly required: Input & Extra;
}[Mode];

interface BoundCallMap<Input, A, E> {
  readonly zero: Effect.Effect<A, E>;
  readonly optional: (input?: Input) => Effect.Effect<A, E>;
  readonly required: (input: Input) => Effect.Effect<A, E>;
}

interface RequestBuilderMap<Input, ReqE> {
  readonly zero: () => Effect.Effect<Request, ReqE>;
  readonly optional: (input?: Input) => Effect.Effect<Request, ReqE>;
  readonly required: (input: Input) => Effect.Effect<Request, ReqE>;
}

export interface ModeAdapter<Mode extends EndpointMode, Input> {
  readonly mapRequest: <ReqE, NextReqE>(
    build: RequestBuilderMap<Input, ReqE>[Mode],
    transform: (request: Request) => Effect.Effect<Request, NextReqE>,
  ) => RequestBuilderMap<Input, ReqE | NextReqE>[Mode];

  readonly addOptional: <Extra, ReqE, ExtraE>(
    build: RequestBuilderMap<Input, ReqE>[Mode],
    apply: (request: Request, input: Option.Option<Extra>) => Effect.Effect<Request, ExtraE>,
  ) => {
    readonly adapter: ModeAdapter<AddOptionalMode<Mode>, MergeInput<Mode, Input, Extra>>;
    readonly buildRequest: RequestBuilderMap<
      MergeInput<Mode, Input, Extra>,
      ReqE | ExtraE
    >[AddOptionalMode<Mode>];
  };

  readonly addRequired: <Extra, ReqE, ExtraE>(
    build: RequestBuilderMap<Input, ReqE>[Mode],
    apply: (request: Request, input: Extra) => Effect.Effect<Request, ExtraE>,
  ) => {
    readonly adapter: ModeAdapter<"required", MergeInput<Mode, Input, Extra>>;
    readonly buildRequest: RequestBuilderMap<
      MergeInput<Mode, Input, Extra>,
      ReqE | ExtraE
    >["required"];
  };

  readonly bindWith: <ReqE, A, ResE>(
    build: RequestBuilderMap<Input, ReqE>[Mode],
    send: (exec: RestExecutor, request: Request) => Effect.Effect<A, ResE>,
  ) => (exec: RestExecutor) => BoundCallMap<Input, A, ReqE | ResE>[Mode];
}

const requiredAdapter = <Input>(): ModeAdapter<"required", Input> => ({
  mapRequest: (build, transform) => (input) => Effect.flatMap(build(input), transform),

  addOptional: (build, apply) => ({
    adapter: requiredAdapter(),
    buildRequest: (input) =>
      Effect.flatMap(build(input), (request) => apply(request, Option.some(input))),
  }),

  addRequired: (build, apply) => ({
    adapter: requiredAdapter(),
    buildRequest: (input) => Effect.flatMap(build(input), (request) => apply(request, input)),
  }),

  bindWith: (build, send) => (exec) => (input) =>
    Effect.flatMap(build(input), (request) => send(exec, request)),
});

const optionalAdapter = <Input>(): ModeAdapter<"optional", Input> => ({
  mapRequest: (build, transform) => (input) => Effect.flatMap(build(input), transform),

  addOptional: (build, apply) => ({
    adapter: optionalAdapter(),
    buildRequest: (input) =>
      Effect.flatMap(build(input), (request) => apply(request, Option.fromUndefinedOr(input))),
  }),

  addRequired: (build, apply) => ({
    adapter: requiredAdapter(),
    buildRequest: (input) => Effect.flatMap(build(input), (request) => apply(request, input)),
  }),

  bindWith: (build, send) => (exec) => (input) =>
    Effect.flatMap(build(input), (request) => send(exec, request)),
});

const zeroAdapter: ModeAdapter<"zero", Record<never, never>> = {
  mapRequest: (build, transform) => () => Effect.flatMap(build(), transform),

  addOptional: (build, apply) => ({
    adapter: optionalAdapter(),
    buildRequest: (input) =>
      Effect.flatMap(build(), (request) => apply(request, Option.fromUndefinedOr(input))),
  }),

  addRequired: (build, apply) => ({
    adapter: requiredAdapter(),
    buildRequest: (input) => Effect.flatMap(build(), (request) => apply(request, input)),
  }),

  bindWith: (build, send) => (exec) => Effect.flatMap(build(), (request) => send(exec, request)),
};

export interface BindableEndpoint<out Bound> {
  readonly bind: (exec: RestExecutor) => Bound;
}

export interface Endpoint<Mode extends EndpointMode, R extends NamedRoute, Input, ReqE, A, ResE>
  extends Pipeable.Pipeable {
  readonly method: Request["method"];
  readonly route: R;
  readonly adapter: ModeAdapter<Mode, Input>;
  readonly buildRequest: RequestBuilderMap<Input, ReqE>[Mode];
  readonly send: (exec: RestExecutor, request: Request) => Effect.Effect<A, ResE>;
  readonly bind: (exec: RestExecutor) => BoundCallMap<Input, A, ReqE | ResE>[Mode];
}

class EndpointImpl<Mode extends EndpointMode, R extends NamedRoute, Input, ReqE, A, ResE>
  extends Pipeable.Class
  implements Endpoint<Mode, R, Input, ReqE, A, ResE>
{
  readonly method: Request["method"];
  readonly route: R;
  readonly adapter: ModeAdapter<Mode, Input>;
  readonly buildRequest: RequestBuilderMap<Input, ReqE>[Mode];
  readonly send: (exec: RestExecutor, request: Request) => Effect.Effect<A, ResE>;
  readonly bind: (exec: RestExecutor) => BoundCallMap<Input, A, ReqE | ResE>[Mode];

  constructor(
    method: Request["method"],
    route: R,
    adapter: ModeAdapter<Mode, Input>,
    buildRequest: RequestBuilderMap<Input, ReqE>[Mode],
    send: (exec: RestExecutor, request: Request) => Effect.Effect<A, ResE>,
  ) {
    super();
    this.method = method;
    this.route = route;
    this.adapter = adapter;
    this.buildRequest = buildRequest;
    this.send = send;
    this.bind = adapter.bindWith(buildRequest, send);
  }
}

export type BoundEndpoint<Ep> = Ep extends BindableEndpoint<infer Bound> ? Bound : never;

export type BoundNamespace<G> = {
  readonly [K in keyof G]: BoundEndpoint<G[K]>;
};

export type BoundEndpoints<T> = {
  readonly [G in keyof T]: BoundNamespace<T[G]>;
};

const sendVoid = (exec: RestExecutor, request: Request) => exec.sendVoid(request);

const createParameterized = <const R extends NamedRoute>(
  method: Request["method"],
  route: R,
): Endpoint<"required", R, ParamsOf<R>, Schema.SchemaError, void, RestExecutionError> =>
  new EndpointImpl(
    method,
    route,
    requiredAdapter<ParamsOf<R>>(),
    (input) =>
      Route.buildEffect(route, input).pipe(Effect.map((built) => Request.make(method, built))),
    sendVoid,
  );

const createStatic = <const R extends NamedRoute>(
  method: Request["method"],
  route: R,
): Endpoint<"zero", R, Record<never, never>, never, void, RestExecutionError> => {
  const baseRequest = Request.make(
    method,
    Route.make<R["name"], RouteDefinition>(route.name, route, {}),
  );

  return new EndpointImpl(method, route, zeroAdapter, () => Effect.succeed(baseRequest), sendVoid);
};

const define = <const R extends NamedRoute>(
  method: Request["method"],
  route: R & ParameterizedRoute<R>,
) => createParameterized<R>(method, route);

const defineStatic = <const R extends NamedRoute>(
  method: Request["method"],
  route: R & StaticRoute<R>,
) => createStatic<R>(method, route);

const methodFactory =
  (method: Request["method"]) =>
  <const R extends NamedRoute>(route: R & ParameterizedRoute<R>) =>
    createParameterized<R>(method, route);

const staticMethodFactory =
  (method: Request["method"]) =>
  <const R extends NamedRoute>(route: R & StaticRoute<R>) =>
    createStatic<R>(method, route);

const withRequestStep = <
  NextMode extends EndpointMode,
  R extends NamedRoute,
  NextInput,
  ReqE,
  ExtraE,
  A,
  ResE,
>(
  endpoint: {
    readonly method: Request["method"];
    readonly route: R;
    readonly send: (exec: RestExecutor, request: Request) => Effect.Effect<A, ResE>;
  },
  step: {
    readonly adapter: ModeAdapter<NextMode, NextInput>;
    readonly buildRequest: RequestBuilderMap<NextInput, ReqE | ExtraE>[NextMode];
  },
): Endpoint<NextMode, R, NextInput, ReqE | ExtraE, A, ResE> =>
  new EndpointImpl(endpoint.method, endpoint.route, step.adapter, step.buildRequest, endpoint.send);

const withOptionalField = <
  Extra,
  Value,
  ExtraE,
  Mode extends EndpointMode,
  R extends NamedRoute,
  Input,
  ReqE,
  A,
  ResE,
>(
  endpoint: Endpoint<Mode, R, Input, ReqE, A, ResE>,
  pick: (input: Extra) => Option.Option<Value>,
  apply: (request: Request, value: Value) => Effect.Effect<Request, ExtraE>,
) =>
  withRequestStep(
    endpoint,
    endpoint.adapter.addOptional<Extra, ReqE, ExtraE>(endpoint.buildRequest, (request, input) =>
      input.pipe(
        Option.flatMap(pick),
        Option.match({
          onNone: () => Effect.succeed(request),
          onSome: (value) => apply(request, value),
        }),
      ),
    ),
  );

const addRequired = <
  Extra,
  ExtraE,
  Mode extends EndpointMode,
  R extends NamedRoute,
  Input,
  ReqE,
  A,
  ResE,
>(
  endpoint: Endpoint<Mode, R, Input, ReqE, A, ResE>,
  apply: (request: Request, input: Extra) => Effect.Effect<Request, ExtraE>,
) =>
  withRequestStep(
    endpoint,
    endpoint.adapter.addRequired<Extra, ReqE, ExtraE>(endpoint.buildRequest, apply),
  );

const withQuery =
  <const Q extends QuerySchema>(schema: Q) =>
  <Mode extends EndpointMode, R extends NamedRoute, Input, ReqE, A, ResE>(
    endpoint: Endpoint<Mode, R, Input, ReqE, A, ResE>,
  ) =>
    withOptionalField(
      endpoint,
      (input: { readonly query?: Q["Type"] }) => Option.fromUndefinedOr(input.query),
      (request, query) => Request.schemaQuery(request, schema, query),
    );

const withBody =
  <const B extends BodySchema>(schema: B) =>
  <Mode extends EndpointMode, R extends NamedRoute, Input, ReqE, A, ResE>(
    endpoint: Endpoint<Mode, R, Input, ReqE, A, ResE>,
  ) =>
    addRequired(endpoint, (request, input: { readonly body: B["Type"] }) =>
      Request.json(request, schema, input.body),
    );

const withOptionalBody =
  <const B extends BodySchema>(schema: B) =>
  <Mode extends EndpointMode, R extends NamedRoute, Input, ReqE, A, ResE>(
    endpoint: Endpoint<Mode, R, Input, ReqE, A, ResE>,
  ) =>
    withOptionalField(
      endpoint,
      (input: { readonly body?: B["Type"] }) => Option.fromUndefinedOr(input.body),
      (request, body) => Request.json(request, schema, body),
    );

const withUrlParamsBody =
  <const B extends Schema.Encoder<UrlParams.Input>>(schema: B) =>
  <Mode extends EndpointMode, R extends NamedRoute, Input, ReqE, A, ResE>(
    endpoint: Endpoint<Mode, R, Input, ReqE, A, ResE>,
  ) =>
    addRequired(endpoint, (request, input: { readonly body: B["Type"] }) =>
      Request.schemaFormUrlEncoded(request, schema, input.body),
    );

const withFormData =
  <Body, E>(buildFormData: FormDataBuilder<Body, E>) =>
  <Mode extends EndpointMode, R extends NamedRoute, Input, ReqE, A, ResE>(
    endpoint: Endpoint<Mode, R, Input, ReqE, A, ResE>,
  ) =>
    addRequired(endpoint, (request, input: { readonly body: Body }) =>
      buildFormData(input.body).pipe(Effect.map((form) => Request.multipart(request, form))),
    );

const withMultipart =
  <const B extends BodySchema, Upload>(bodySchema: B, buildFormData: MultipartBuilder<B, Upload>) =>
  <Mode extends EndpointMode, R extends NamedRoute, Input, ReqE, A, ResE>(
    endpoint: Endpoint<Mode, R, Input, ReqE, A, ResE>,
  ) =>
    addRequired(
      endpoint,
      (
        request,
        input: { readonly body: B["Type"]; readonly files?: ReadonlyArray<Upload> },
      ): Effect.Effect<Request, HttpBody.HttpBodyError | Schema.SchemaError> =>
        Option.fromUndefinedOr(input.files).pipe(
          Option.filter(Arr.isReadonlyArrayNonEmpty),
          Option.match({
            onNone: () => Request.json(request, bodySchema, input.body),
            onSome: (files) =>
              buildFormData(input.body, files).pipe(
                Effect.map((form) => Request.multipart(request, form)),
              ),
          }),
        ),
    );

const withAuditLogReason = <Mode extends EndpointMode, R extends NamedRoute, Input, ReqE, A, ResE>(
  endpoint: Endpoint<Mode, R, Input, ReqE, A, ResE>,
) =>
  withOptionalField(
    endpoint,
    (input: { readonly reason?: string }) => Option.fromUndefinedOr(input.reason),
    (request, reason) => Request.auditLogReason(request, reason),
  );

const unauthenticated = <Mode extends EndpointMode, R extends NamedRoute, Input, ReqE, A, ResE>(
  endpoint: Endpoint<Mode, R, Input, ReqE, A, ResE>,
): Endpoint<Mode, R, Input, ReqE, A, ResE> =>
  new EndpointImpl(
    endpoint.method,
    endpoint.route,
    endpoint.adapter,
    endpoint.adapter.mapRequest(endpoint.buildRequest, (request) =>
      Effect.succeed(Request.unauthenticated(request)),
    ),
    endpoint.send,
  );

const withResponse =
  <const Res extends ResponseSchema>(schema: Res) =>
  <Mode extends EndpointMode, R extends NamedRoute, Input, ReqE, A, ResE>(
    endpoint: Endpoint<Mode, R, Input, ReqE, A, ResE>,
  ): Endpoint<Mode, R, Input, ReqE, Res["Type"], RestExecutionError | Schema.SchemaError> =>
    new EndpointImpl(
      endpoint.method,
      endpoint.route,
      endpoint.adapter,
      endpoint.buildRequest,
      (exec, request) => exec.sendJson(request, schema),
    );

const withOptionalResponse =
  <const Res extends ResponseSchema>(schema: Res) =>
  <Mode extends EndpointMode, R extends NamedRoute, Input, ReqE, A, ResE>(
    endpoint: Endpoint<Mode, R, Input, ReqE, A, ResE>,
  ): Endpoint<
    Mode,
    R,
    Input,
    ReqE,
    Option.Option<Res["Type"]>,
    RestExecutionError | Schema.SchemaError
  > =>
    new EndpointImpl(
      endpoint.method,
      endpoint.route,
      endpoint.adapter,
      endpoint.buildRequest,
      (exec, request) => exec.sendOptionalJson(request, schema),
    );

export const Endpoint = {
  define,
  defineStatic,
  get: methodFactory("GET"),
  post: methodFactory("POST"),
  put: methodFactory("PUT"),
  patch: methodFactory("PATCH"),
  delete: methodFactory("DELETE"),
  getStatic: staticMethodFactory("GET"),
  postStatic: staticMethodFactory("POST"),
  putStatic: staticMethodFactory("PUT"),
  patchStatic: staticMethodFactory("PATCH"),
  deleteStatic: staticMethodFactory("DELETE"),
  withQuery,
  withBody,
  withOptionalBody,
  withUrlParamsBody,
  withFormData,
  withMultipart,
  withAuditLogReason,
  unauthenticated,
  withResponse,
  withOptionalResponse,
};

type BindableNamespace<G> = {
  readonly [K in keyof G]: BindableEndpoint<BoundEndpoint<G[K]>>;
};

interface BindEndpointLambda extends Struct.Lambda {
  <Bound>(endpoint: BindableEndpoint<Bound>): Bound;
  readonly "~lambda.out": BoundEndpoint<this["~lambda.in"]>;
}

interface BindNamespaceLambda extends Struct.Lambda {
  <G extends BindableNamespace<G>>(group: G): BoundNamespace<G>;
  readonly "~lambda.out": BoundNamespace<this["~lambda.in"]>;
}

/**
 * Bind a single declarative endpoint to a `RestExecutor`.
 */
export const bindEndpoint = <Bound>(exec: RestExecutor, endpoint: BindableEndpoint<Bound>): Bound =>
  endpoint.bind(exec);

/**
 * Bind a single-level namespace of endpoints to a `RestExecutor`.
 */
export const bindNamespace = <const G extends BindableNamespace<G>>(
  exec: RestExecutor,
  group: G,
): BoundNamespace<G> =>
  Struct.map(
    group,
    Struct.lambda<BindEndpointLambda>((endpoint) => endpoint.bind(exec)),
  );

/**
 * Bind a 1-level grouped endpoint registry to a `RestExecutor`.
 */
export const bindEndpoints = <const T extends { readonly [N in keyof T]: BindableNamespace<T[N]> }>(
  exec: RestExecutor,
  tree: T,
): BoundEndpoints<T> =>
  Struct.map(
    tree,
    Struct.lambda<BindNamespaceLambda>((group) => bindNamespace(exec, group)),
  );
