import { Array as Arr, Data, Effect, Match, Option, Predicate, Redacted, Schema } from "effect";

export const HttpMethod = Schema.Literals(["GET", "POST", "PUT", "PATCH", "DELETE"]);

export type HttpMethod = typeof HttpMethod.Type;

export const RateLimitKind = Schema.Literals(["None", "Path", "Major"]);

export type RateLimitKind = typeof RateLimitKind.Type;

export interface RateLimitOptions {
  readonly global?: boolean;
}

export interface NoRateLimit {
  readonly _tag: "None";
  readonly global: boolean;
}

export interface PathRateLimit {
  readonly _tag: "Path";
  readonly global: boolean;
}

export interface MajorRateLimit<K = string> {
  readonly _tag: "Major";
  readonly keys: readonly [K, ...K[]];
  readonly global: boolean;
}

export type RateLimitRule<K = string> = NoRateLimit | PathRateLimit | MajorRateLimit<K>;

interface RateLimitRuleDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: RateLimitRule<this["A"]>;
}

const rateLimitRule = Data.taggedEnum<RateLimitRuleDefinition>();

export const RateLimit = {
  none: (options?: RateLimitOptions): NoRateLimit =>
    rateLimitRule.None({ global: options?.global ?? true }),

  path: (options?: RateLimitOptions): PathRateLimit =>
    rateLimitRule.Path({ global: options?.global ?? true }),

  major: <const K extends string>(...keys: readonly [K, ...K[]]): MajorRateLimit<K> =>
    rateLimitRule.Major<K>({ keys, global: true }),

  withoutGlobal: <R extends RateLimitRule<string>>(rule: R): R => ({
    ...rule,
    global: false,
  }),
};

export type RouteParameter = string | number | bigint | Redacted.Redacted<string>;

export type RouteEncodedParameter = string | number | bigint;

export type RouteParameters = Readonly<Record<string, RouteParameter>>;

export type RouteEncodedParameters = Readonly<Record<string, RouteEncodedParameter>>;

type ParamsKeys<S extends Schema.Codec<RouteParameters, RouteEncodedParameters>> = Extract<
  keyof Schema.Schema.Type<S>,
  string
>;

/**
 * Extract placeholders from a URL template.
 *
 * "/channels/{channelId}/messages/{messageId}"
 * -> "channelId" | "messageId"
 */
type PathKeys<P extends string> = P extends `${string}{${infer K}}${infer Rest}`
  ? K | PathKeys<Rest>
  : never;

/**
 * Ensure all URL placeholders are present in the
 * decoded parameter schema.
 */
type CheckedPath<
  S extends Schema.Codec<RouteParameters, RouteEncodedParameters>,
  P extends string,
> = Exclude<PathKeys<P>, ParamsKeys<S>> extends never ? P : never;

export interface RouteDefinition<
  S extends Schema.Codec<RouteParameters, RouteEncodedParameters> = Schema.Codec<
    RouteParameters,
    RouteEncodedParameters
  >,
> {
  readonly params: S;
  readonly path: string;
  readonly rateLimit: RateLimitRule<string>;
}

export type NamedRoute<
  Name extends string = string,
  D extends RouteDefinition = RouteDefinition,
> = D & { readonly name: Name };

type ParamsOf<D extends RouteDefinition> = Schema.Schema.Type<D["params"]>;

export interface Route<Name extends string = string> {
  readonly _tag: Name;
  readonly path: string;
  readonly pattern: string;

  readonly rateLimit: {
    readonly kind: RateLimitKind;
    readonly major: Option.Option<readonly string[]>;
    readonly global: boolean;
  };
}

const formatParameter = (value: RouteParameter | undefined): string =>
  Redacted.isRedacted(value) ? Redacted.value(value) : String(value);

/**
 * Interpolate already-typed route parameters.
 *
 * The parameter schema and path template are
 * checked when the route is defined.
 */
const NonDotSegment = Schema.String.check(
  Schema.makeFilter(
    (value) => (value !== "." && value !== "..") || "Route parameter cannot be a dot-segment",
  ),
);

const decodeNonDotSegment = Schema.decodeEffect(NonDotSegment);

const encodePathSegment = (value: string): string => {
  if (value === ".") return "%2E";

  if (value === "..") return "%2E%2E";

  return encodeURIComponent(value);
};

const renderPath = <T extends RouteParameters>(pattern: string, params: T): string =>
  pattern.replace(/\{([^{}]+)\}/g, (_, key: string) =>
    encodePathSegment(formatParameter(params[key])),
  );

/**
 * Declare a route.
 *
 * The compiler verifies:
 * - Parameters are URL-compatible primitives.
 * - Every placeholder exists in the parameter schema.
 * - Rate-limit major keys exist in the path template.
 */
const define = <
  const S extends Schema.Codec<RouteParameters, RouteEncodedParameters>,
  const P extends string,
>(definition: {
  readonly params: S;
  readonly path: P & CheckedPath<S, P>;
  readonly rateLimit: RateLimitRule<NoInfer<PathKeys<P>>>;
}) => definition;

/**
 * Declare a named route descriptor directly.
 */
const named = <
  const Name extends string,
  const S extends Schema.Codec<RouteParameters, RouteEncodedParameters>,
  const P extends string,
>(
  name: Name,
  definition: {
    readonly params: S;
    readonly path: P & CheckedPath<S, P>;
    readonly rateLimit: RateLimitRule<NoInfer<PathKeys<P>>>;
  },
) => ({ ...definition, name });

const buildRoute = <const Name extends string>(
  name: Name,
  definition: RouteDefinition,
  values: RouteParameters,
): Route<Name> => {
  const rule = definition.rateLimit;

  const major: Option.Option<readonly string[]> = Match.valueTags(rule, {
    None: () => Option.none<readonly string[]>(),

    Path: () => Option.none<readonly string[]>(),

    Major: ({ keys }) => Option.some(Arr.map(keys, (key) => formatParameter(values[key]))),
  });

  return {
    _tag: name,
    path: renderPath(definition.path, values),
    pattern: definition.path,

    rateLimit: {
      kind: rule._tag,
      major,
      global: rule.global,
    },
  };
};

/**
 * Construct a resolved route from typed parameters.
 */
const make = <const Name extends string, const D extends RouteDefinition>(
  name: Name,
  definition: D,
  params: NoInfer<ParamsOf<D>>,
): Route<Name> => buildRoute(name, definition, params);

/**
 * Validate and encode route parameters, then construct a resolved route.
 */
const buildEffect = <const Name extends string, const D extends NamedRoute<Name>>(
  route: D,
  params: NoInfer<ParamsOf<D>>,
): Effect.Effect<Route<Name>, Schema.SchemaError> =>
  Effect.gen(function* () {
    const encoded = yield* Schema.encodeEffect(route.params)(params);

    for (const value of Object.values(encoded)) {
      if (Predicate.isString(value)) {
        yield* decodeNonDotSegment(value);
      }
    }

    return buildRoute(route.name, route, encoded);
  });

export const Route = {
  define,
  named,
  make,
  buildEffect,
};
