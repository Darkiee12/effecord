import { Data } from "effect";
import type { DiscordRest } from "#rest/client";
import type { Effect } from "effect";
import type { GatewayDecodeError } from "#model/gateway";

export class GatewaySocketError extends Data.TaggedError("GatewaySocketError")<{
  readonly cause: unknown;
  readonly closeCode?: number;
}> {}

export class GatewayFatalClose extends Data.TaggedError("GatewayFatalClose")<{
  readonly shardId: number;
  readonly code: number;
  readonly reason: string;
}> {}

export class GatewayZombieConnection extends Data.TaggedError("GatewayZombieConnection")<{
  readonly shardId: number;
}> {}

export class GatewaySendError extends Data.TaggedError("GatewaySendError")<{
  readonly shardId: number;
  readonly reason: "Disconnected" | "QueueFull" | "RateLimited" | "InvalidPayload" | "UnknownShard";
}> {}

export class GatewayConfigurationError extends Data.TaggedError("GatewayConfigurationError")<{
  readonly reason: string;
}> {}

export class GatewayDiscoveryError extends Data.TaggedError("GatewayDiscoveryError")<{
  readonly cause: Effect.Error<DiscordRest["Service"]["gateway"]["getBot"]>;
}> {}

export type GatewayError =
  | GatewaySocketError
  | GatewayFatalClose
  | GatewayZombieConnection
  | GatewaySendError
  | GatewayConfigurationError
  | GatewayDiscoveryError
  | GatewayDecodeError;
