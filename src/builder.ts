import { unstable_rethrow } from "next/navigation";
import type { StandardSchemaV1 } from "./standard-schema";
import { ActionError, type ActionResult, ValidationError } from "./errors";
import { findUnserializable, formDataToObject, isFormData } from "./utils";

/* ---------------------------------- types --------------------------------- */

type Simplify<T> = { [K in keyof T]: T[K] } & {};

/** What a middleware returns is merged into ctx. Returning nothing leaves ctx unchanged. */
type Merge<TCtx, TAdd> = TAdd extends object
  ? Simplify<Omit<TCtx, keyof TAdd> & TAdd>
  : TCtx;

export type Middleware<
  TCtxIn extends object = {},
  TCtxAdd extends object | void = object | void,
> = (opts: { ctx: TCtxIn }) => TCtxAdd | Promise<TCtxAdd>;

type NoSchema = undefined;
type AnySchema = StandardSchemaV1 | NoSchema;

type InputOf<S extends AnySchema> = S extends StandardSchemaV1
  ? StandardSchemaV1.InferInput<S>
  : undefined;
type OutputOf<S extends AnySchema> = S extends StandardSchemaV1
  ? StandardSchemaV1.InferOutput<S>
  : undefined;

/** Optional when the schema accepts `undefined`; absent when there is no schema. */
type QueryArgs<S extends AnySchema> = [S] extends [StandardSchemaV1]
  ? undefined extends InputOf<S>
    ? [input?: InputOf<S>]
    : [input: InputOf<S>]
  : [];

type MutationArgs<S extends AnySchema> = [S] extends [StandardSchemaV1]
  ? undefined extends InputOf<S>
    ? [input?: InputOf<S> | FormData]
    : [input: InputOf<S> | FormData]
  : [input?: FormData];

export type Handler<TCtx, S extends AnySchema, TOut> = (opts: {
  input: OutputOf<S>;
  ctx: TCtx;
}) => TOut | Promise<TOut>;

export type Query<TArgs extends unknown[], TOut> = (
  ...args: TArgs
) => Promise<TOut>;

/**
 * A mutation can be called directly (`createPost({ title })`), used as a form
 * action (`<form action={createPost}>`), or passed to `useActionState`
 * (`(prevState, formData)`). The `useActionState` overload is last so React's
 * type inference picks it.
 */
export interface Mutation<TArgs extends unknown[], TOut> {
  (...args: TArgs): Promise<ActionResult<TOut>>;
  (
    prevState: ActionResult<TOut> | null,
    formData: FormData,
  ): Promise<ActionResult<TOut>>;
}

export interface ServerFnOptions {
  /**
   * Called with unexpected errors from mutations before they are masked as
   * `INTERNAL_ERROR`. Use it for logging/Sentry. Defaults to `console.error`.
   * Not called for `ActionError`, `ValidationError`, or redirect/notFound.
   */
  onError?: (error: unknown) => void;
  /**
   * In development, warn once per query when `ctx` holds values `"use cache"`
   * can't serialize (functions, class instances). Default `true`.
   */
  devWarnings?: boolean;
}

interface Def {
  middlewares: Middleware<any, any>[];
  schema: StandardSchemaV1 | undefined;
  options: ServerFnOptions;
}

/* -------------------------------- pipeline -------------------------------- */

// Deliberately deterministic: no Date.now / Math.random / crypto, and no
// cookies()/headers(), so it never interferes with prerendering or "use cache".
async function run(
  def: Def,
  rawInput: unknown,
): Promise<{ input: unknown; ctx: Record<string, unknown> }> {
  let ctx: Record<string, unknown> = {};
  for (const mw of def.middlewares) {
    const add = await mw({ ctx });
    if (add && typeof add === "object") ctx = { ...ctx, ...add };
  }

  let input: unknown = undefined;
  if (def.schema) {
    const raw = isFormData(rawInput) ? formDataToObject(rawInput) : rawInput;
    const result = await def.schema["~standard"].validate(raw);
    if (result.issues) throw new ValidationError(result.issues);
    input = result.value;
  }
  return { input, ctx };
}

function isDev(): boolean {
  return (
    typeof process !== "undefined" && process.env.NODE_ENV === "development"
  );
}

/* --------------------------------- builder -------------------------------- */

export class ServerFnBuilder<TCtx extends object, S extends AnySchema> {
  readonly #def: Def;

  /** @internal use `serverFn()` */
  constructor(def: Def) {
    this.#def = def;
  }

  /**
   * Add middleware. The object it returns is merged into `ctx`; return nothing
   * for a pure guard. It can throw, or call `redirect()`/`notFound()`.
   * Runs before validation, in the order added.
   */
  use<TAdd extends object | void>(
    middleware: Middleware<TCtx, TAdd>,
  ): ServerFnBuilder<Merge<TCtx, TAdd>, S> {
    return new ServerFnBuilder({
      ...this.#def,
      middlewares: [...this.#def.middlewares, middleware],
    });
  }

  /** Validate input with any Standard Schema (Zod, Valibot, ArkType, ...). Optional. */
  input<TSchema extends StandardSchemaV1>(
    schema: TSchema,
  ): ServerFnBuilder<TCtx, TSchema> {
    return new ServerFnBuilder({ ...this.#def, schema });
  }

  /**
   * For reads (server components, route handlers, other server code).
   * Returns the handler's value; throws `ValidationError` on bad input.
   * Errors, redirect() and notFound() propagate untouched.
   *
   * You may put `"use cache"` as the first line of the handler. Its arguments
   * (`{ input, ctx }`) become the cache key, so keep `ctx` plain data.
   */
  query<TOut>(handler: Handler<TCtx, S, TOut>): Query<QueryArgs<S>, TOut> {
    const def = this.#def;
    let warned = false;
    return async (...args: unknown[]) => {
      const { input, ctx } = await run(def, args[0]);
      if (!warned && def.options.devWarnings !== false && isDev()) {
        const bad = findUnserializable(ctx, "ctx");
        if (bad) {
          warned = true;
          console.warn(
            `[next-serverfn] ${bad} is not plain data. If this query uses "use cache" inline, ` +
              `Next.js can't serialize it into the cache key. Move the cached part into a ` +
              `separate function and pass only what it needs (e.g. an id). ` +
              `Silence with serverFn({ devWarnings: false }).`,
          );
        }
      }
      return handler({ input: input as OutputOf<S>, ctx: ctx as TCtx });
    };
  }

  /**
   * For writes (server actions). Never throws, except Next.js control flow
   * (redirect, notFound, forbidden, unauthorized), which passes through.
   * Returns `ActionResult` so errors survive production error masking.
   * Accepts a plain object or FormData, and works with `useActionState`.
   */
  mutation<TOut>(
    handler: Handler<TCtx, S, TOut>,
  ): Mutation<MutationArgs<S>, TOut> {
    const def = this.#def;
    const onError =
      def.options.onError ?? ((err: unknown) => console.error(err));

    const fn = async (...args: unknown[]): Promise<ActionResult<TOut>> => {
      // useActionState / form action with prev state: (prevState, formData)
      const raw = args.length >= 2 && isFormData(args[1]) ? args[1] : args[0];
      try {
        const { input, ctx } = await run(def, raw);
        const data = await handler({
          input: input as OutputOf<S>,
          ctx: ctx as TCtx,
        });
        return { success: true, data };
      } catch (err) {
        unstable_rethrow(err);

        if (err instanceof ValidationError) {
          return {
            success: false,
            error: {
              code: "VALIDATION_ERROR",
              message: err.message,
              fieldErrors: err.fieldErrors,
            },
          };
        }
        if (err instanceof ActionError) {
          return {
            success: false,
            error: { code: err.code, message: err.message },
          };
        }
        onError(err);
        return {
          success: false,
          error: { code: "INTERNAL_ERROR", message: "Something went wrong" },
        };
      }
    };
    return fn as Mutation<MutationArgs<S>, TOut>;
  }
}

/* ---------------------------------- entry --------------------------------- */

/**
 * Create a base server function builder. Extend it with `.use()` to make
 * authed/admin variants, then finish with `.query()` or `.mutation()`.
 */
export function serverFn(
  options: ServerFnOptions = {},
): ServerFnBuilder<{}, NoSchema> {
  return new ServerFnBuilder({ middlewares: [], schema: undefined, options });
}

/**
 * Define a reusable middleware. To require ctx from earlier middleware,
 * annotate it: `createMiddleware(({ ctx }: { ctx: { user: User } }) => ...)`.
 */
export function createMiddleware<
  TCtxIn extends object = {},
  TCtxAdd extends object | void = void,
>(middleware: Middleware<TCtxIn, TCtxAdd>): Middleware<TCtxIn, TCtxAdd> {
  return middleware;
}
