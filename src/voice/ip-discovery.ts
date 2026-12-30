/**
 * Discord UDP IP Discovery 74-byte request encoder and response decoder.
 *
 * @see https://docs.discord.com/developers/topics/voice-connections#ip-discovery
 * @module
 */
import { Effect } from "effect";
import { VoiceIpDiscoveryError } from "./error";

/**
 * Fixed byte size of a Discord UDP IP Discovery packet (`74` bytes).
 */
export const IP_DISCOVERY_PACKET_SIZE = 74 as const;

/**
 * Packet type field (`u16be`) for an outbound IP Discovery request (`0x0001`).
 */
export const IP_DISCOVERY_REQUEST_TYPE = 0x0001 as const;

/**
 * Packet type field (`u16be`) for an inbound IP Discovery response (`0x0002`).
 */
export const IP_DISCOVERY_RESPONSE_TYPE = 0x0002 as const;

/**
 * Length field (`u16be`) excluding the 4-byte type+length prefix (`70` bytes).
 */
export const IP_DISCOVERY_BODY_LENGTH = 70 as const;

const ADDRESS_OFFSET = 8;
const ADDRESS_FIELD_LENGTH = 64;
const PORT_OFFSET = 72;

/**
 * External UDP endpoint returned by Discord's IP Discovery server.
 */
export interface IpDiscoveryResult {
  readonly ssrc: number;
  readonly address: string;
  readonly port: number;
}

const asciiDecoder = new TextDecoder("ascii");

/**
 * Encodes a 74-byte big-endian Discord UDP IP Discovery request packet for `ssrc`.
 */
export const encodeIpDiscoveryRequest = (ssrc: number): Uint8Array => {
  const packet = new Uint8Array(IP_DISCOVERY_PACKET_SIZE);
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);

  view.setUint16(0, IP_DISCOVERY_REQUEST_TYPE, false);
  view.setUint16(2, IP_DISCOVERY_BODY_LENGTH, false);
  view.setUint32(4, ssrc >>> 0, false);

  return packet;
};

/**
 * Decodes and validates a 74-byte big-endian Discord UDP IP Discovery response.
 */
export const decodeIpDiscoveryResponse = (
  packet: Uint8Array,
): Effect.Effect<IpDiscoveryResult, VoiceIpDiscoveryError> => {
  if (packet.byteLength !== IP_DISCOVERY_PACKET_SIZE) {
    return Effect.fail(
      new VoiceIpDiscoveryError({
        reason: `Expected 74-byte IP Discovery response, received ${String(packet.byteLength)} bytes`,
        packetLength: packet.byteLength,
      }),
    );
  }

  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  const type = view.getUint16(0, false);

  if (type !== IP_DISCOVERY_RESPONSE_TYPE) {
    return Effect.fail(
      new VoiceIpDiscoveryError({
        reason: `Unexpected IP Discovery packet type 0x${type.toString(16).padStart(4, "0")} (expected 0x0002)`,
        packetLength: packet.byteLength,
      }),
    );
  }

  const bodyLength = view.getUint16(2, false);

  if (bodyLength !== IP_DISCOVERY_BODY_LENGTH) {
    return Effect.fail(
      new VoiceIpDiscoveryError({
        reason: `Unexpected IP Discovery body length ${String(bodyLength)} (expected 70)`,
        packetLength: packet.byteLength,
      }),
    );
  }

  const ssrc = view.getUint32(4, false);
  const addressSlice = packet.subarray(ADDRESS_OFFSET, ADDRESS_OFFSET + ADDRESS_FIELD_LENGTH);
  const nullIndex = addressSlice.indexOf(0);
  const addressBytes = nullIndex === -1 ? addressSlice : addressSlice.subarray(0, nullIndex);
  const address = asciiDecoder.decode(addressBytes);

  if (address.length === 0) {
    return Effect.fail(
      new VoiceIpDiscoveryError({
        reason: "IP Discovery response contained an empty address field",
        packetLength: packet.byteLength,
      }),
    );
  }

  const port = view.getUint16(PORT_OFFSET, false);

  if (port === 0) {
    return Effect.fail(
      new VoiceIpDiscoveryError({
        reason: "IP Discovery response contained port 0",
        packetLength: packet.byteLength,
      }),
    );
  }

  return Effect.succeed({ ssrc, address, port });
};
