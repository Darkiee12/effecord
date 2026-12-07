export type BuilderSlot = 0;

declare const BoundsErrorSymbol: unique symbol;

declare const BoundedItemsSymbol: unique symbol;

/**
 * Branded compile-time diagnostic message surfaced on invalid builder call sites.
 */
export interface BoundsErrorBrand<Message extends string> {
  readonly [BoundsErrorSymbol]: Message;
}

/**
 * Tuple-shaped compile-time diagnostic brand for invalid rest/array builder arguments.
 */
export type TupleBoundsError<Message extends string> = readonly [BoundsErrorBrand<Message>];

/**
 * Phantom covariant length brand attached to bounded component outputs.
 */
export interface BoundedItemsBrand<Items> {
  readonly [BoundedItemsSymbol]?: Items;
}

/**
 * Construct a fixed-length readonly tuple of length `N` (used for small Discord bounds <= 25).
 */
export type BuildTuple<
  N extends number,
  Item = BuilderSlot,
  Acc extends ReadonlyArray<Item> = readonly [],
> = number extends N
  ? ReadonlyArray<Item>
  : Acc["length"] extends N
    ? Acc
    : BuildTuple<N, Item, readonly [...Acc, Item]>;

/**
 * Evaluates to `true` when `Items` has strictly more than `Max` elements.
 */
export type ExceedsMax<
  Element,
  Items extends ReadonlyArray<Element>,
  Max extends number,
> = Items extends readonly [...BuildTuple<Max, Element>, Element, ...ReadonlyArray<Element>]
  ? true
  : false;

/**
 * Evaluates to `true` when `Items` has at least `Min` elements.
 */
export type HasAtLeast<
  Element,
  Items extends ReadonlyArray<Element>,
  Min extends number,
> = Items extends readonly [...BuildTuple<Min, Element>, ...ReadonlyArray<Element>] ? true : false;

/**
 * Validate at compile time that `Items` is a fixed tuple with length in `Min..Max`.
 * Dynamic `ReadonlyArray` values are rejected and directed to `DynamicAlternative`.
 */
export type AssertTupleLength<
  Element,
  Items extends ReadonlyArray<Element>,
  Min extends number,
  Max extends number,
  Label extends string,
  DynamicAlternative extends string = `${Label}Of`,
> = number extends Items["length"]
  ? TupleBoundsError<`Dynamic arrays are not statically bounded for ${Label}; use ${DynamicAlternative} for runtime validation`>
  : false extends HasAtLeast<Element, Items, Min>
    ? TupleBoundsError<`Expected at least ${Min} items for ${Label} (got ${Items["length"]})`>
    : true extends ExceedsMax<Element, Items, Max>
      ? TupleBoundsError<`Expected at most ${Max} items for ${Label} (got ${Items["length"]})`>
      : Items;

/**
 * Brand-only compile-time length assertion for object-option parameters (emits one error at the call site).
 */
export type AssertTupleLengthBrand<
  Element,
  Items extends ReadonlyArray<Element>,
  Min extends number,
  Max extends number,
  Label extends string,
  Target,
  DynamicAlternative extends string = `${Label}Of`,
> = number extends Items["length"]
  ? BoundsErrorBrand<`Dynamic arrays are not statically bounded for ${Label}; use ${DynamicAlternative} for runtime validation`>
  : false extends HasAtLeast<Element, Items, Min>
    ? BoundsErrorBrand<`Expected at least ${Min} items for ${Label} (got ${Items["length"]})`>
    : true extends ExceedsMax<Element, Items, Max>
      ? BoundsErrorBrand<`Expected at most ${Max} items for ${Label} (got ${Items["length"]})`>
      : Target;

type ConcatLength<
  Element,
  A extends ReadonlyArray<Element>,
  B extends ReadonlyArray<Element>,
> = readonly [...A, ...B] extends infer Joined extends ReadonlyArray<Element>
  ? Joined["length"]
  : number;

/**
 * Validate at compile time that appending `Added` to `Existing` does not exceed `Max`.
 * Rejects dynamic containers or dynamic arrays, directing callers to `DynamicAlternative`.
 */
export type AssertAppendLength<
  Element,
  Existing extends ReadonlyArray<Element>,
  Added extends ReadonlyArray<Element>,
  Max extends number,
  Label extends string,
  DynamicAlternative extends string,
  Target,
> = number extends Existing["length"]
  ? BoundsErrorBrand<`Dynamic containers are not statically bounded for ${Label}; use ${DynamicAlternative}`>
  : number extends Added["length"]
    ? BoundsErrorBrand<`Dynamic arrays are not statically bounded for ${Label}; use ${DynamicAlternative}`>
    : true extends ExceedsMax<Element, readonly [...Existing, ...Added], Max>
      ? BoundsErrorBrand<`Expected at most ${Max} items for ${Label} (got ${ConcatLength<Element, Existing, Added>})`>
      : Target;

/**
 * Append `Added` slots to `Existing`, widening to `ReadonlyArray<BuilderSlot>` when either side is dynamic.
 */
export type AppendSlots<
  Existing extends ReadonlyArray<BuilderSlot>,
  Added extends ReadonlyArray<BuilderSlot>,
> = number extends Existing["length"]
  ? ReadonlyArray<BuilderSlot>
  : number extends Added["length"]
    ? ReadonlyArray<BuilderSlot>
    : readonly [...Existing, ...Added];

type TupleToSlots<ItemBase, Items extends ReadonlyArray<ItemBase>> = {
  readonly [K in keyof Items]: BuilderSlot;
};

/**
 * Flatten variadic entries of single items or arrays/tuples into a slot counter tuple, stopping in O(Max).
 */
export type FlattenSlotItems<
  ItemBase,
  Items extends ReadonlyArray<ItemBase | ReadonlyArray<ItemBase>>,
  Max extends number,
  Acc extends ReadonlyArray<BuilderSlot> = readonly [],
> = number extends Items["length"]
  ? ReadonlyArray<BuilderSlot>
  : true extends ExceedsMax<BuilderSlot, Acc, Max>
    ? Acc
    : Items extends readonly [
          infer Head extends ItemBase | ReadonlyArray<ItemBase>,
          ...infer Tail extends ReadonlyArray<ItemBase | ReadonlyArray<ItemBase>>,
        ]
      ? Head extends ReadonlyArray<ItemBase>
        ? number extends Head["length"]
          ? ReadonlyArray<BuilderSlot>
          : true extends ExceedsMax<ItemBase, Head, Max>
            ? readonly [...BuildTuple<Max, BuilderSlot>, BuilderSlot]
            : FlattenSlotItems<
                ItemBase,
                Tail,
                Max,
                readonly [...Acc, ...TupleToSlots<ItemBase, Head>]
              >
        : FlattenSlotItems<ItemBase, Tail, Max, readonly [...Acc, BuilderSlot]>
      : Acc;

/**
 * Convert a possibly-dynamic item tuple or array into a slot counter tuple, returning `BoundsErrorBrand` if over `Max`.
 */
export type SlotsFromInitialItems<
  ItemBase,
  Items extends ReadonlyArray<ItemBase>,
  Max extends number,
> = number extends Items["length"]
  ? ReadonlyArray<BuilderSlot>
  : true extends ExceedsMax<ItemBase, Items, Max>
    ? readonly [...BuildTuple<Max, BuilderSlot>, BuilderSlot]
    : TupleToSlots<ItemBase, Items>;

/**
 * Validate that adding `Added` slots to `Existing` stays within `Max` when both are statically bounded.
 */
export type CanAppendSlots<
  Existing extends ReadonlyArray<BuilderSlot>,
  Added extends ReadonlyArray<BuilderSlot>,
  Max extends number,
> = number extends Existing["length"]
  ? true
  : number extends Added["length"]
    ? true
    : true extends ExceedsMax<BuilderSlot, readonly [...Existing, ...Added], Max>
      ? false
      : true;

/**
 * Require a slot tuple to contain at least one element when statically sized, while permitting dynamic arrays.
 */
export type NonEmptySlots<Slots extends ReadonlyArray<BuilderSlot>> = number extends Slots["length"]
  ? Slots
  : Slots extends readonly [BuilderSlot, ...ReadonlyArray<BuilderSlot>]
    ? Slots
    : readonly [BuilderSlot, ...ReadonlyArray<BuilderSlot>];

type Digit = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";

type HexChar = Digit | "a" | "b" | "c" | "d" | "e" | "f" | "A" | "B" | "C" | "D" | "E" | "F";

type DigitsStrictlyBelow = {
  readonly "0": never;
  readonly "1": "0";
  readonly "2": "0" | "1";
  readonly "3": "0" | "1" | "2";
  readonly "4": "0" | "1" | "2" | "3";
  readonly "5": "0" | "1" | "2" | "3" | "4";
  readonly "6": "0" | "1" | "2" | "3" | "4" | "5";
  readonly "7": "0" | "1" | "2" | "3" | "4" | "5" | "6";
  readonly "8": "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7";
  readonly "9": "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8";
};

type CompareEqualLengthDigits<A extends string, B extends string> = A extends ""
  ? B extends ""
    ? true
    : false
  : A extends `${infer HeadA}${infer TailA}`
    ? B extends `${infer HeadB}${infer TailB}`
      ? HeadA extends HeadB
        ? CompareEqualLengthDigits<TailA, TailB>
        : HeadB extends Digit
          ? HeadA extends DigitsStrictlyBelow[HeadB]
            ? true
            : false
          : false
      : false
    : false;

type CountColorDigits<
  S extends string,
  Count extends ReadonlyArray<BuilderSlot> = readonly [],
> = S extends ""
  ? Count["length"] extends 0
    ? false
    : Count["length"]
  : Count["length"] extends 8
    ? "too_long"
    : S extends `${infer Head}${infer Tail}`
      ? Head extends Digit
        ? CountColorDigits<Tail, readonly [...Count, 0]>
        : false
      : false;

type IsValidColor24String<S extends string> =
  CountColorDigits<S> extends infer Len
    ? Len extends 1 | 2 | 3 | 4 | 5 | 6 | 7
      ? true
      : Len extends 8
        ? CompareEqualLengthDigits<S, "16777215">
        : false
    : false;

type CheckSingleColor24<N extends number> = number extends N ? true : IsValidColor24String<`${N}`>;

type IsSixHexChars<
  S extends string,
  Count extends ReadonlyArray<BuilderSlot> = readonly [],
> = S extends ""
  ? Count["length"] extends 6
    ? true
    : false
  : Count["length"] extends 6
    ? false
    : S extends `${infer Head}${infer Tail}`
      ? Head extends HexChar
        ? IsSixHexChars<Tail, readonly [...Count, 0]>
        : false
      : false;

type CheckHexColor<S extends string> = `#${string}` extends S
  ? true
  : S extends `#${infer Body}`
    ? IsSixHexChars<Body>
    : false;

/**
 * Compile-time validation for 24-bit RGB integer literals (`0..0xffffff`), allowing wider `number` variables for runtime checks.
 */
export type ValidColor24<N extends number> = [CheckSingleColor24<N>] extends [true]
  ? N
  : BoundsErrorBrand<`Expected 24-bit RGB integer between 0 and 16777215 (0xffffff), got ${N}`>;

type CheckAccentColorMember<Color extends number | null> = Color extends null
  ? true
  : Color extends number
    ? CheckSingleColor24<Color>
    : false;

/**
 * Compile-time validation for nullable 24-bit RGB integer accent colors (`0..0xffffff | null`).
 */
export type ValidAccentColor<Color extends number | null> = [
  CheckAccentColorMember<Color>,
] extends [true]
  ? Color
  : BoundsErrorBrand<"Expected 24-bit RGB integer (0..0xffffff) or null">;

/**
 * Compile-time validation for `#RRGGBB` hex color literals, allowing dynamic `` `#${string}` `` variables for runtime checks.
 */
export type ValidHexColor<S extends string> = [CheckHexColor<S>] extends [true]
  ? S
  : BoundsErrorBrand<`Expected #RRGGBB hex color string, got "${S}"`>;

type CheckEmbedColorMember<Color extends number | `#${string}`> = Color extends number
  ? CheckSingleColor24<Color>
  : Color extends string
    ? CheckHexColor<Color>
    : false;

/**
 * Compile-time validation for embed color literals (24-bit integer or `#RRGGBB` hex string).
 */
export type ValidEmbedColor<Color extends number | `#${string}`> = [
  CheckEmbedColorMember<Color>,
] extends [true]
  ? Color
  : BoundsErrorBrand<"Expected 24-bit RGB integer (0..0xffffff) or #RRGGBB hex color">;
