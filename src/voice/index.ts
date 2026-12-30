/**
 * Discord Voice Gateway v8, WebSocket session state machine, UDP transport
 * port, DAVE/MLS session lifecycle, Opus audio send/receive pipeline,
 * `VoiceManager`, RTP v2 framing, UDP IP Discovery, and AEAD transport cipher
 * primitives for Effecord.
 *
 * Pure TypeScript with zero native dependencies—safe across Node, Bun, Deno,
 * and Cloudflare Workers. For Node.js / Bun `node:dgram` UDP sockets, import
 * `VoiceUdpTransportNode` from `effecord/voice/node`.
 *
 * @see https://docs.discord.com/developers/topics/voice-connections
 * @see https://daveprotocol.com/
 * @module
 */
export * from "#model/voice";

export * from "./audio";

export * from "./cipher";

export * from "./dave";

export * from "./error";

export * from "./gateway";

export * from "./ip-discovery";

export * from "./manager";

export * from "./protocol";

export * from "./rtp";

export * from "./udp";
