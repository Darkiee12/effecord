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
  new (props: { readonly bits: bigint }): BitSetInstance<Id, Name>;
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
  const mask = (flag: Name): bigint => BigInt(HashMap.getUnsafe(definitions, flag));

  const allBits = HashMap.reduce(definitions, 0n, (acc, value) => acc | BigInt(value));

  const buildFlags = (create: (bits: bigint) => BitSet): Readonly<Record<Name, BitSet>> => {
    const entries = HashMap.toEntries(definitions);
    const first = entries[0];

    if (first === undefined) {
      throw new Error(`BitSet "${identifier}" requires at least one flag definition`);
    }

    const flags = Record.singleton(first[0], create(BigInt(first[1])));

    for (const [name, value] of entries.slice(1)) {
      Record.assignProperty(flags, name, create(BigInt(value)));
    }

    return Object.freeze(flags);
  };

  class BitSet extends Schema.Class<BitSet, { readonly _bitSetId?: Id }>(identifier)({
    bits: Schema.BigInt.check(
      Schema.makeFilter((bits) => bits >= 0n || "Bitfield must be non-negative"),
    ),
  }) {
    static readonly empty: BitSet = new this({ bits: 0n });

    static readonly all: BitSet = new this({ bits: allBits });

    static readonly flags: Readonly<Record<Name, BitSet>> = buildFlags(
      (bits) => new this({ bits }),
    );

    static readonly of = (...flags: ReadonlyArray<Name>): BitSet => {
      const bits = flags.reduce((acc, flag) => acc | mask(flag), 0n);

      return new BitSet({ bits });
    };

    static readonly except = (...flags: ReadonlyArray<Name>): BitSet => {
      const excluded = flags.reduce((acc, flag) => acc | mask(flag), 0n);

      return new BitSet({ bits: allBits & ~excluded });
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
      return flags.some((flag) => this.has(flag));
    }

    all(flags: ReadonlyArray<Name>): boolean {
      return flags.every((flag) => this.has(flag));
    }

    missing(flags: ReadonlyArray<Name>): Array<Name> {
      return flags.filter((flag) => !this.has(flag));
    }

    toArray(): Array<Name> {
      return HashMap.toEntries(definitions)
        .filter(([flag]) => this.has(flag))
        .map(([flag]) => flag);
    }

    add(flag: Name): BitSet {
      return new BitSet({
        bits: this.bits | mask(flag),
      });
    }

    remove(flag: Name): BitSet {
      return new BitSet({
        bits: this.bits & ~mask(flag),
      });
    }

    without(...flags: ReadonlyArray<Name>): BitSet {
      const excluded = flags.reduce((acc, flag) => acc | mask(flag), 0n);

      return new BitSet({
        bits: this.bits & ~excluded,
      });
    }

    difference(other: BitSetInstance<Id, Name>): BitSet {
      return new BitSet({
        bits: this.bits & ~other.bits,
      });
    }

    union(other: BitSetInstance<Id, Name>): BitSet {
      return new BitSet({
        bits: this.bits | other.bits,
      });
    }

    intersect(other: BitSetInstance<Id, Name>): BitSet {
      return new BitSet({
        bits: this.bits & other.bits,
      });
    }

    override toString(): string {
      return this.bits.toString();
    }
  }

  // Discord permission fields are decimal strings.
  const decimal = Schema.String.check(Schema.isPattern(/^(0|[1-9]\d*)$/)).pipe(
    Schema.decodeTo(Schema.BigInt, SchemaTransformation.bigintFromString),
  );

  const fromString = decimal.pipe(
    Schema.decodeTo(BitSet, {
      decode: SchemaGetter.transform((bits) => ({ bits })),
      encode: SchemaGetter.transform(({ bits }) => bits),
    }),
  );

  // User and channel flags are JSON numbers.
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
