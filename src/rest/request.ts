import { Effect, Schema } from "effect";
import { Headers, HttpClientRequest, UrlParams } from "effect/http";

import type { HttpMethod, Route } from "./types";

/**
 * Discord-aware HTTP request.
 *
 * Keeps route metadata alongside Effect's
 * immutable HttpClientRequest.
 */
export interface Request<Name extends string = string> {
  readonly method: HttpMethod;
  readonly route: Route<Name>;
  readonly http: HttpClientRequest.HttpClientRequest;
  readonly auth: boolean;
}

const withHttp = <Name extends string>(
  request: Request<Name>,
  http: HttpClientRequest.HttpClientRequest,
): Request<Name> => ({
  method: request.method,
  route: request.route,
  http,
  auth: request.auth,
});

/**
 * Apply an HTTP transformation while preserving
 * the route's type and rate-limit metadata.
 */
const mapHttp = <Name extends string>(
  request: Request<Name>,
  transform: (http: HttpClientRequest.HttpClientRequest) => HttpClientRequest.HttpClientRequest,
): Request<Name> => withHttp(request, transform(request.http));

const make = <const Name extends string>(
  method: HttpMethod,
  route: Route<Name>,
  options?: { readonly auth?: boolean },
): Request<Name> => ({
  method,
  route,
  http: HttpClientRequest.make(method)(route.path),
  auth: options?.auth ?? true,
});

const unauthenticated = <Name extends string>(request: Request<Name>): Request<Name> => ({
  ...request,
  auth: false,
});

/**
 * Set request headers.
 */
const headers = <Name extends string>(
  request: Request<Name>,
  input: Headers.Input,
): Request<Name> => mapHttp(request, HttpClientRequest.setHeaders(input));

const AuditLogReason = Schema.String.check(
  Schema.isBetweenCodePoints(1, 512),
  Schema.makeFilter((reason) => reason.isWellFormed() || "Expected valid Unicode"),
);

const auditLogReason = <Name extends string>(request: Request<Name>, reason: string) =>
  Schema.decodeEffect(AuditLogReason)(reason).pipe(
    Effect.map((value) => headers(request, { "X-Audit-Log-Reason": encodeURIComponent(value) })),
  );

/**
 * Set URL query parameters.
 */
const query = <Name extends string>(
  request: Request<Name>,
  input: UrlParams.Input,
): Request<Name> => mapHttp(request, HttpClientRequest.setUrlParams(input));

/**
 * Encode and validate URL query parameters using an Effect Schema.
 */
const schemaQuery = <Name extends string, S extends Schema.Encoder<UrlParams.Input>>(
  request: Request<Name>,
  schema: S,
  input: NoInfer<S["Type"]>,
) => Schema.encodeEffect(schema)(input).pipe(Effect.map((encoded) => query(request, encoded)));

/**
 * Encode a request body using an Effect Schema.
 *
 * Returns Effect because encoding can fail.
 */
const json = <Name extends string, S extends Schema.Constraint>(
  request: Request<Name>,
  schema: S,
  body: NoInfer<S["Type"]>,
) =>
  HttpClientRequest.schemaBodyJson(schema)(request.http, body).pipe(
    Effect.map((http): Request<Name> => withHttp(request, http)),
  );

/**
 * Attach an `application/x-www-form-urlencoded` request body.
 */
const formUrlEncoded = <Name extends string>(
  request: Request<Name>,
  input: UrlParams.Input,
): Request<Name> => mapHttp(request, HttpClientRequest.bodyUrlParams(input));

/**
 * Encode and validate an `application/x-www-form-urlencoded` body using an Effect Schema.
 */
const schemaFormUrlEncoded = <Name extends string, S extends Schema.Encoder<UrlParams.Input>>(
  request: Request<Name>,
  schema: S,
  body: NoInfer<S["Type"]>,
) =>
  Schema.encodeEffect(schema)(body).pipe(Effect.map((encoded) => formUrlEncoded(request, encoded)));

/**
 * Attach a multipart/form-data body.
 */
const multipart = <Name extends string>(request: Request<Name>, body: FormData): Request<Name> =>
  mapHttp(request, HttpClientRequest.bodyFormData(body));

export const Request = {
  make,
  unauthenticated,
  headers,
  auditLogReason,
  query,
  schemaQuery,
  json,
  formUrlEncoded,
  schemaFormUrlEncoded,
  multipart,
};
