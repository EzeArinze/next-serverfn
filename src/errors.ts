import type { StandardSchemaV1 } from "./standard-schema";

/** Field path (dot-joined, e.g. `"address.city"`, `"tags.0"`) → messages. Form-level issues use `"_root"`. */
export type FieldErrors = Record<string, string[]>;

/** Thrown by `.query()` (and caught by `.mutation()`) when input fails validation. */
export class ValidationError extends Error {
  readonly issues: ReadonlyArray<StandardSchemaV1.Issue>;
  readonly fieldErrors: FieldErrors;

  constructor(issues: ReadonlyArray<StandardSchemaV1.Issue>) {
    super("Invalid input");
    this.name = "ValidationError";
    this.issues = issues;
    this.fieldErrors = toFieldErrors(issues);
  }
}

/**
 * Throw from a handler or middleware when the message is safe to show the user.
 * `.mutation()` returns it as `{ success: false, error: { code, message } }`.
 * Any other error is masked as `INTERNAL_ERROR`.
 */
export class ActionError<TCode extends string = string> extends Error {
  readonly code: TCode;

  constructor(message: string, code: TCode = "ACTION_ERROR" as TCode) {
    super(message);
    this.name = "ActionError";
    this.code = code;
  }
}

export type ActionErrorCode = "VALIDATION_ERROR" | "ACTION_ERROR" | "INTERNAL_ERROR" | (string & {});

export type ActionResult<T> =
  | { success: true; data: T }
  | {
      success: false;
      error: { code: ActionErrorCode; message: string; fieldErrors?: FieldErrors };
    };

export function toFieldErrors(issues: ReadonlyArray<StandardSchemaV1.Issue>): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of issues) {
    const key =
      issue.path?.map((seg) => String(typeof seg === "object" ? seg.key : seg)).join(".") || "_root";
    (out[key] ??= []).push(issue.message);
  }
  return out;
}
