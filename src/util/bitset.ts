/**
 * Type-safe `bigint`-backed bitfield factory and Effect `Schema` codecs
 * (`fromString` for Discord decimal permission strings, `fromNumber` for JSON
 * integer flags such as message, channel, and user flags).
 *
 * **Throw semantics:** {@link make} synchronously `@throws` `Error` if `definitions`
 * is empty. Bitset lookup/mutation methods (`of`, `except`, `has`, `add`, `remove`,
 * `without`) assume valid flag keys from `definitions` and throw if an unknown key
 * is passed at runtime bypassing TypeScript.
 *
 * @see https://discord.com/developers/docs/topics/permissions#permissions-bitwise-permission-flags
 * @module
 */
import { HashMap, Record, Schema, SchemaGetter, SchemaTransformation } from "effect";

/** Immutable bitfield instance supporting bitwise inspection, set algebra, and flag enumeration. */
export interface BitSetInstance<Id extends string, Name extends string> {
  readonly _bitSetId?: Id;
  readonly bits: bigint;
  /** Returns `true` when no flag bits are set (`bits === 0n`). */
  isEmpty(): boolean;
  /** Returns `true` when `other` has the exact same underlying bitmask as this instance. */
  equals(other: BitSetInstance<Id, Name>): boolean;
  /** Returns `true` when every bit set in this instance is also set in `other`. */
  isSubsetOf(other: BitSetInstance<Id, Name>): boolean;
  has(flag: Name): boolean;
  any(flags: ReadonlyArray<Name>): boolean;
  all(flags: ReadonlyArray<Name>): boolean;
  missing(flags: ReadonlyArray<Name>): Array<Name>;
  toArray(): Array<Name>;
  add(flag: Name): BitSetInstance<Id, Name>;
  remove(flag: Name): BitSetInstance<Id, Name>;
  without(...flags: ReadonlyArray<Name>): BitSetInstance<Id, Name>;
  difference(other: BitSetInstance<Id, Name>): BitSetInstance<Id, Name>;
  union(other: BitSetInstance<Id, Name>): BitSetInstance<Id, Name>;
  intersect(other: BitSetInstance<Id, Name>): BitSetInstance<Id, Name>;
  toString(): string;
}

/** Effect `Schema.Class` constructor and static flag helpers produced by {@link make}. */
export type BitSetConstructor<Id extends string, Name extends string> = Schema.Codec<
  BitSetInstance<Id, Name>,
  { readonly bits: bigint }
> & {
  new (
    props: { readonly bits: bigint },
    options?: { readonly disableChecks?: boolean },
  ): BitSetInstance<Id, Name>;
  readonly empty: BitSetInstance<Id, Name>;
  readonly all: BitSetInstance<Id, Name>;
  readonly flags: Readonly<Record<Name, BitSetInstance<Id, Name>>>;
  readonly of: (...flags: ReadonlyArray<Name>) => BitSetInstance<Id, Name>;
  readonly except: (...flags: ReadonlyArray<Name>) => BitSetInstance<Id, Name>;
};

/** Complete bitset bundle returned by {@link make}, including `fromString` and `fromNumber` codecs. */
export interface BitSetModule<Id extends string, Name extends string> {
  readonly BitSet: BitSetConstructor<Id, Name>;
  readonly empty: BitSetInstance<Id, Name>;
  readonly all: BitSetInstance<Id, Name>;
  readonly of: (...flags: ReadonlyArray<Name>) => BitSetInstance<Id, Name>;
  readonly except: (...flags: ReadonlyArray<Name>) => BitSetInstance<Id, Name>;
  readonly flags: Readonly<Record<Name, BitSetInstance<Id, Name>>>;
  readonly fromString: Schema.Codec<BitSetInstance<Id, Name>, string>;
  readonly fromNumber: Schema.Codec<BitSetInstance<Id, Name>, number>;
}

const LOW_32_MASK = 0xffffffffn;
const BIT_64_LIMIT = 1n << 64n;

const singleBitPosition = (bit: bigint): number => {
  if (bit <= 0n || bit >= BIT_64_LIMIT || (bit & (bit - 1n)) !== 0n) {
    return -1;
  }

  const low = Number(bit & LOW_32_MASK);

  if (low !== 0) {
    return 31 - Math.clz32(low);
  }

  const high = Number((bit >> 32n) & LOW_32_MASK);

  return 32 + (31 - Math.clz32(high));
};

/**
 * Construct a nominal `bigint`-backed bitset class, flag table, and Effect `Schema`
 * codecs (`fromString` for decimal strings, `fromNumber` for safe integers).
 *
 * @throws `Error` synchronously if `definitions` is empty (`BitSet "<id>" requires at least one flag definition`).
 */
export const make = <const Id extends string, Name extends string>(
  identifier: Id,
  definitions: HashMap.HashMap<Name, number | bigint>,
): BitSetModule<Id, Name> => {
  const rawEntries = HashMap.toEntries(definitions);
  const firstEntry = rawEntries[0];

  if (firstEntry === undefined) {
    throw new Error(`BitSet "${identifier}" requires at least one flag definition`);
  }

  const maskByName = new Map<Name, bigint>();
  const compiledEntries: Array<readonly [Name, bigint]> = [];
  const lowNames: Array<Name | undefined> = Array.from({ length: 32 }, () => undefined);
  const highNames: Array<Name | undefined> = Array.from({ length: 32 }, () => undefined);
  let allBits = 0n;
  let useDense64 = true;

  for (const [name, rawValue] of rawEntries) {
    const bit = BigInt(rawValue);
    maskByName.set(name, bit);
    compiledEntries.push([name, bit]);
    allBits |= bit;

    if (useDense64) {
      const pos = singleBitPosition(bit);

      if (pos < 0) {
        useDense64 = false;
      } else if (pos < 32) {
        if (lowNames[pos] !== undefined) {
          useDense64 = false;
        } else {
          lowNames[pos] = name;
        }
      } else {
        const highPos = pos - 32;

        if (highNames[highPos] !== undefined) {
          useDense64 = false;
        } else {
          highNames[highPos] = name;
        }
      }
    }
  }

  const mask = (flag: Name): bigint => {
    const bit = maskByName.get(flag);

    if (bit === undefined) {
      throw new Error(`Unknown flag "${String(flag)}" for BitSet "${identifier}"`);
    }

    return bit;
  };

  const buildFlags = (create: (bits: bigint) => BitSet): Readonly<Record<Name, BitSet>> => {
    const flags = Record.singleton(firstEntry[0], create(BigInt(firstEntry[1])));

    for (let i = 1; i < compiledEntries.length; i += 1) {
      const entry = compiledEntries[i];

      if (entry !== undefined) {
        Record.assignProperty(flags, entry[0], create(entry[1]));
      }
    }

    return Object.freeze(flags);
  };

  class BitSet extends Schema.Class<BitSet, { readonly _bitSetId?: Id }>(identifier)({
    bits: Schema.BigInt.check(
      Schema.makeFilter((bits) => bits >= 0n || "Bitfield must be non-negative"),
    ),
  }) {
    static readonly empty: BitSet = new this({ bits: 0n }, { disableChecks: true });

    static readonly all: BitSet = new this({ bits: allBits }, { disableChecks: true });

    static readonly flags: Readonly<Record<Name, BitSet>> = buildFlags(
      (bits) => new this({ bits }, { disableChecks: true }),
    );

    static readonly of = (...flags: ReadonlyArray<Name>): BitSet => {
      let bits = 0n;

      for (let i = 0; i < flags.length; i += 1) {
        const flag = flags[i];

        if (flag !== undefined) {
          bits |= mask(flag);
        }
      }

      if (bits === 0n) {
        return BitSet.empty;
      }

      return new BitSet({ bits }, { disableChecks: true });
    };

    static readonly except = (...flags: ReadonlyArray<Name>): BitSet => {
      let excluded = 0n;

      for (let i = 0; i < flags.length; i += 1) {
        const flag = flags[i];

        if (flag !== undefined) {
          excluded |= mask(flag);
        }
      }

      const bits = allBits & ~excluded;

      if (bits === 0n) {
        return BitSet.empty;
      }

      return new BitSet({ bits }, { disableChecks: true });
    };

    isEmpty(): boolean {
      return this.bits === 0n;
    }

    equals(other: BitSetInstance<Id, Name>): boolean {
      return this.bits === other.bits;
    }

    isSubsetOf(other: BitSetInstance<Id, Name>): boolean {
      return (this.bits & other.bits) === this.bits;
    }

    has(flag: Name): boolean {
      const bit = mask(flag);

      return (this.bits & bit) === bit;
    }

    any(flags: ReadonlyArray<Name>): boolean {
      const bits = this.bits;

      for (let i = 0; i < flags.length; i += 1) {
        const flag = flags[i];

        if (flag !== undefined) {
          const bit = mask(flag);

          if ((bits & bit) === bit) {
            return true;
          }
        }
      }

      return false;
    }

    all(flags: ReadonlyArray<Name>): boolean {
      const bits = this.bits;

      for (let i = 0; i < flags.length; i += 1) {
        const flag = flags[i];

        if (flag !== undefined) {
          const bit = mask(flag);

          if ((bits & bit) !== bit) {
            return false;
          }
        }
      }

      return true;
    }

    missing(flags: ReadonlyArray<Name>): Array<Name> {
      const bits = this.bits;
      const result: Array<Name> = [];

      for (let i = 0; i < flags.length; i += 1) {
        const flag = flags[i];

        if (flag !== undefined) {
          const bit = mask(flag);

          if ((bits & bit) !== bit) {
            result.push(flag);
          }
        }
      }

      return result;
    }

    toArray(): Array<Name> {
      const bits = this.bits;

      if (bits === 0n) {
        return [];
      }

      const out: Array<Name> = [];

      if (useDense64) {
        let low = Number(bits & LOW_32_MASK) | 0;

        while (low !== 0) {
          const lsb = low & -low;
          const name = lowNames[31 - Math.clz32(lsb)];

          if (name !== undefined) {
            out.push(name);
          }

          low ^= lsb;
        }

        let high = Number((bits >> 32n) & LOW_32_MASK) | 0;

        while (high !== 0) {
          const lsb = high & -high;
          const name = highNames[31 - Math.clz32(lsb)];

          if (name !== undefined) {
            out.push(name);
          }

          high ^= lsb;
        }

        return out;
      }

      for (let i = 0; i < compiledEntries.length; i += 1) {
        const entry = compiledEntries[i];

        if (entry !== undefined && (bits & entry[1]) === entry[1]) {
          out.push(entry[0]);
        }
      }

      return out;
    }

    add(flag: Name): BitSet {
      const next = this.bits | mask(flag);

      return next === this.bits ? this : new BitSet({ bits: next }, { disableChecks: true });
    }

    remove(flag: Name): BitSet {
      const next = this.bits & ~mask(flag);

      if (next === this.bits) {
        return this;
      }

      return next === 0n ? BitSet.empty : new BitSet({ bits: next }, { disableChecks: true });
    }

    without(...flags: ReadonlyArray<Name>): BitSet {
      let excluded = 0n;

      for (let i = 0; i < flags.length; i += 1) {
        const flag = flags[i];

        if (flag !== undefined) {
          excluded |= mask(flag);
        }
      }

      const next = this.bits & ~excluded;

      if (next === this.bits) {
        return this;
      }

      return next === 0n ? BitSet.empty : new BitSet({ bits: next }, { disableChecks: true });
    }

    difference(other: BitSetInstance<Id, Name>): BitSet {
      const next = this.bits & ~other.bits;

      if (next === this.bits) {
        return this;
      }

      return next === 0n ? BitSet.empty : new BitSet({ bits: next }, { disableChecks: true });
    }

    union(other: BitSetInstance<Id, Name>): BitSet {
      const next = this.bits | other.bits;

      return next === this.bits ? this : new BitSet({ bits: next }, { disableChecks: true });
    }

    intersect(other: BitSetInstance<Id, Name>): BitSet {
      const next = this.bits & other.bits;

      if (next === this.bits) {
        return this;
      }

      return next === 0n ? BitSet.empty : new BitSet({ bits: next }, { disableChecks: true });
    }

    override toString(): string {
      return this.bits.toString();
    }
  }

  const decimal = Schema.String.check(Schema.isPattern(/^(0|[1-9]\d*)$/)).pipe(
    Schema.decodeTo(Schema.BigInt, SchemaTransformation.bigintFromString),
  );

  const fromString = decimal.pipe(
    Schema.decodeTo(BitSet, {
      decode: SchemaGetter.transform((bits) => ({ bits })),
      encode: SchemaGetter.transform(({ bits }) => bits),
    }),
  );

  const fromNumber = Schema.Int.check(
    Schema.isBetween({
      minimum: 0,
      maximum: Number.MAX_SAFE_INTEGER,
    }),
  ).pipe(
    Schema.decodeTo(BitSet, {
      decode: SchemaGetter.transform((value) => ({ bits: BigInt(value) })),
      encode: SchemaGetter.transform(({ bits }) => Number(bits)),
    }),
  );

  return {
    BitSet,
    empty: BitSet.empty,
    all: BitSet.all,
    of: BitSet.of,
    except: BitSet.except,
    flags: BitSet.flags,
    fromString,
    fromNumber,
  };
};
