/* -------------------------------------------------------------------------- */
/*  Onion middleware: each middleware wraps everything after it via next().   */
/* -------------------------------------------------------------------------- */

declare const ctxType: unique symbol;
const RESULT: unique symbol = Symbol("next-serverfn.result");

/**
 * What `next()` resolves to. Return it from the middleware unchanged.
 * `data` is the handler's return value (read-only, for logging or tracing).
 * `TAdd` is type-only: it carries the ctx a middleware added.
 */
export interface MiddlewareResult<TAdd extends object = {}> {
  readonly [RESULT]: true;
  readonly data: unknown;
  readonly [ctxType]?: TAdd;
}

export interface NextFn {
  /** Continue without adding to ctx. */
  (): Promise<MiddlewareResult<{}>>;
  /** Continue, merging `ctx` into the context seen by later middleware and the handler. */
  <TAdd extends object>(opts: { ctx: TAdd }): Promise<MiddlewareResult<TAdd>>;
}

export interface MiddlewareOptions<TCtx extends object = {}> {
  /** Context added by earlier middleware. */
  ctx: TCtx;
  /** Run the rest of the chain (later middleware, validation, handler). Call exactly once and return its result. */
  next: NextFn;
}

export type Middleware<TCtxIn extends object = {}, TAdd extends object = {}> = (
  opts: MiddlewareOptions<TCtxIn>,
) => Promise<MiddlewareResult<TAdd>>;

/**
 * Define a reusable middleware.
 *
 * ```ts
 * const auth = createMiddleware(async ({ next }) => {
 *   const session = await getSession();
 *   if (!session) redirect("/login");
 *   return next({ ctx: { user: session.user } });
 * });
 * ```
 *
 * To require ctx from earlier middleware, annotate the options:
 * `createMiddleware(async ({ ctx, next }: MiddlewareOptions<{ user: User }>) => ...)`.
 */
export function createMiddleware<TCtxIn extends object = {}, TAdd extends object = {}>(
  middleware: Middleware<TCtxIn, TAdd>,
): Middleware<TCtxIn, TAdd> {
  return middleware;
}

/**
 * Runs the middleware chain around `inner` (validation + handler).
 * Each middleware must call next() exactly once and return its result.
 * Deterministic: no clocks, randomness or request APIs.
 */
export async function runChain(
  middlewares: ReadonlyArray<Middleware<any, any>>,
  inner: (ctx: Record<string, unknown>) => Promise<unknown>,
): Promise<unknown> {
  const call = async (index: number, ctx: Record<string, unknown>): Promise<MiddlewareResult> => {
    const mw = middlewares[index];
    if (!mw) return { [RESULT]: true, data: await inner(ctx) };

    let called = false;
    let produced: MiddlewareResult | undefined;
    const next = (async (opts?: { ctx?: unknown }) => {
      if (called) {
        throw new Error(`[next-serverfn] next() was called more than once in middleware #${index + 1}.`);
      }
      called = true;
      const add = opts?.ctx;
      const nextCtx = add && typeof add === "object" ? { ...ctx, ...(add as object) } : ctx;
      produced = await call(index + 1, nextCtx);
      return produced;
    }) as NextFn;

    const returned = await mw({ ctx, next });
    if (!called) {
      throw new Error(
        `[next-serverfn] Middleware #${index + 1} returned without calling next(). ` +
          `Return next() to continue, or throw / redirect() to stop.`,
      );
    }
    if (produced === undefined || returned !== produced) {
      throw new Error(`[next-serverfn] Middleware #${index + 1} must return the result of next() (did you forget "return"?).`);
    }
    return returned;
  };

  return (await call(0, {})).data;
}
