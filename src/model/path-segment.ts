import { Schema } from "effect";

const DisallowedPathSegmentChars = /[/\\?#]/;

const ReservedPathSegments: ReadonlySet<string> = new Set([".", ".."]);

/**
 * Returns `true` when `value` is well-formed Unicode and contains no path traversal
 * segments (`.` / `..`) or URL path/query/fragment delimiters (`/`, `\`, `?`, `#`).
 */
export const isSafePathSegment = (value: string): boolean =>
  !ReservedPathSegments.has(value) &&
  !DisallowedPathSegmentChars.test(value) &&
  value.isWellFormed();

/**
 * Creates an Effect Schema filter rejecting path traversal segments, URL delimiters,
 * and ill-formed Unicode surrogate sequences.
 */
export const safePathSegmentFilter = (message: string) =>
  Schema.makeFilter<string>((value) => isSafePathSegment(value) || message);
