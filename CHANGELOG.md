# Changelog

## 0.2.0

### Breaking: middleware now wraps the handler with `next()`

Middleware no longer returns an object to merge into `ctx`. It receives `{ ctx, next }`, must call `next()` exactly once, and must return its result. This lets middleware run code after the handler (logging, timing, tracing) and catch the handler's errors (e.g. turn database errors into `ActionError`s).

**Migrating from 0.1.0**

```ts
// 0.1.0
const auth = createMiddleware(async () => {
  const session = await getSession();
  if (!session) redirect("/login");
  return { user: session.user };
});
const guard = authedFn.use(({ ctx }) => {
  if (ctx.user.role !== "admin") redirect("/");
});

// 0.2.0
const auth = createMiddleware(async ({ next }) => {
  const session = await getSession();
  if (!session) redirect("/login");
  return next({ ctx: { user: session.user } });
});
const guard = authedFn.use(async ({ ctx, next }) => {
  if (ctx.user.role !== "admin") redirect("/");
  return next();
});
```

- `return { ...values }` becomes `return next({ ctx: { ...values } })`.
- Returning nothing (a guard) becomes `return next()`.
- Middleware that required upstream ctx by annotating `({ ctx }: { ctx: { user: User } })` now annotates with the new `MiddlewareOptions` type: `({ ctx, next }: MiddlewareOptions<{ user: User }>)`.

Forgetting to return `next()` is a type error. If it slips past the types, the call fails with a clear `[next-serverfn]` error.

### Added

- Types: `MiddlewareOptions`, `MiddlewareResult`, `NextFn`.
- `result.data` on the value `next()` resolves to: the handler's return value, read-only.

## 0.1.0

Initial release.
