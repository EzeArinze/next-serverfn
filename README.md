# next-serverfn

Type-safe, validated server functions for Next.js.

Pass a schema and write plain business logic. Everything Next.js gives you still works inside the handler: `redirect()`, `notFound()`, `revalidatePath()`, `updateTag()`, `cookies()`, and `"use cache"`.

- **Any validation library**: Zod, Valibot, ArkType, or anything that implements [Standard Schema](https://standardschema.dev)
- **Middleware with typed `ctx`**: auth, guards, logging, error mapping. Each middleware wraps the handler with `next()`
- **`.query()` for reads**: returns data directly and can use `"use cache"`
- **`.mutation()` for writes**: returns `{ success, data | error }`, works with `<form action>` and `useActionState`
- **No runtime dependencies** (only the `server-only` marker)

```bash
npm install next-serverfn
```

Requires Next.js 15+. Tested on Next.js 16 with Cache Components.

## Quick start

### 1. Base functions and middleware

```ts
// lib/fn.ts
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { serverFn, createMiddleware } from "next-serverfn";

export const auth = createMiddleware(async ({ next }) => {
  const session = await getSession(await cookies());
  if (!session) redirect("/login");
  return next({ ctx: { user: { id: session.user.id, role: session.user.role } } }); // merged into ctx
});

export const fn = serverFn(); // ctx: {}
export const authedFn = fn.use(auth); // ctx: { user }
export const adminFn = authedFn.use(async ({ ctx, next }) => {
  if (ctx.user.role !== "admin") redirect("/");
  return next(); // a pure guard: ctx unchanged
});
```

### 2. Queries (reads)

```ts
// lib/data.ts
import { z } from "zod";
import { notFound } from "next/navigation";
import { cacheLife, cacheTag } from "next/cache";
import { fn } from "./fn";

export const getPost = fn
  .input(z.object({ id: z.string() }))
  .query(async ({ input }) => {
    "use cache";
    cacheTag(`post-${input.id}`);
    cacheLife("hours");

    const post = await db.post.findUnique({ where: { id: input.id } });
    if (!post) notFound();
    return post;
  });

export const getLatestPosts = fn.query(async () => {
  "use cache";
  cacheTag("posts");
  cacheLife("minutes");
  return db.post.findMany({ take: 10 });
});
```

```tsx
const post = await getPost({ id }); // typed, validated, cached
const posts = await getLatestPosts(); // no input, no arguments
```

### 3. Mutations (writes)

```ts
// app/posts/actions.ts
"use server";
import { z } from "zod";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { ActionError } from "next-serverfn";
import { authedFn } from "@/lib/fn";

export const createPost = authedFn
  .input(z.object({ title: z.string().min(3), body: z.string().min(10) }))
  .mutation(async ({ input, ctx }) => {
    const taken = await db.post.findFirst({ where: { title: input.title } });
    if (taken)
      throw new ActionError("That title is already taken", "TITLE_TAKEN");

    const post = await db.post.create({
      data: { ...input, authorId: ctx.user.id },
    });
    updateTag("posts");
    redirect(`/posts/${post.id}`);
  });
```

```tsx
"use client";
import { useActionState } from "react";
import { createPost } from "./actions";

export function NewPostForm() {
  const [state, formAction, pending] = useActionState(createPost, null);
  return (
    <form action={formAction}>
      <input name="title" />
      {state?.success === false && (
        <p>{state.error.fieldErrors?.title?.[0] ?? state.error.message}</p>
      )}
      <textarea name="body" />
      <button disabled={pending}>Publish</button>
    </form>
  );
}
```

You can also call a mutation directly with an object: `await deletePost({ id })`.

## API

### `serverFn(options?)`

Creates a base builder. Builders are immutable, so every method returns a new one and you can safely branch from a shared base.

| Option           | Default         |                                                                                              |
| ---------------- | --------------- | -------------------------------------------------------------------------------------------- |
| `onError(error)` | `console.error` | Called with unexpected mutation errors before they are masked. Use it for logging or Sentry. |
| `devWarnings`    | `true`          | In development, warn when a query's `ctx` holds values `"use cache"` can't serialize.        |

### `.use(middleware)`

A middleware receives `{ ctx, next }` and wraps everything after it: later middleware, validation and the handler.

- **`return next()`** continues with `ctx` unchanged.
- **`return next({ ctx: { ... } })`** continues and merges those values into `ctx` (later keys override earlier ones).
- **Code after `await next()`** runs after the handler. `result.data` holds the handler's return value, read-only.
- **To stop**, throw (e.g. an `ActionError`), or call `redirect()` / `notFound()`.

Middleware runs in the order added, on every call. Validation runs after all middleware, so unauthenticated requests are rejected before parsing, and a `ValidationError` passes back out through each middleware's `next()`.

Each middleware must call `next()` exactly once and return what it returns. Returning a plain object or forgetting `return` is a type error. If it slips through anyway (e.g. via a cast), the call fails with a clear `[next-serverfn]` error naming the middleware's position.

```ts
// Runs code after the handler
const timing = createMiddleware(async ({ next }) => {
  const start = performance.now(); // not Date.now(): Cache Components flags it during prerender
  const result = await next();
  console.log(`took ${performance.now() - start}ms`);
  return result;
});

// Catches handler errors and turns them into user-safe ones
const mapDbErrors = createMiddleware(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    unstable_rethrow(error); // from "next/navigation": let redirect()/notFound() through
    if (isUniqueViolation(error)) throw new ActionError("Already exists", "DUPLICATE");
    throw error;
  }
});
```

**If a middleware catches errors from `next()`, call `unstable_rethrow(error)` first.** `redirect()` and `notFound()` work by throwing, so a catch block that swallows everything would swallow them too.

### `createMiddleware(fn)`

Defines a reusable middleware with typed `ctx` and `next`. To require ctx from earlier middleware, annotate the options with `MiddlewareOptions`:

```ts
import { createMiddleware, type MiddlewareOptions } from "next-serverfn";

const requireAdmin = createMiddleware(async ({ ctx, next }: MiddlewareOptions<{ user: User }>) => {
  if (ctx.user.role !== "admin") throw new ActionError("Forbidden", "FORBIDDEN");
  return next();
});
authedFn.use(requireAdmin); // ✅
fn.use(requireAdmin); // ❌ type error: no user in ctx
```

### `.input(schema)`

Optional. Takes any Standard Schema. The handler receives the schema's _output_ type, so defaults and transforms are applied. When called with `FormData`, entries are turned into an object first. Repeated keys become arrays, Next's internal `$ACTION_*` fields are dropped, and values stay strings, so use coercion such as `z.coerce.number()`.

Without `.input()`, the function takes no arguments and `input` is `undefined`.

### `.query(handler)` → `(input) => Promise<T>`

- Returns the handler's value.
- Throws `ValidationError` (with `.fieldErrors`) on bad input.
- Errors, `redirect()`, and `notFound()` propagate untouched.

### `.mutation(handler)` → `(input) => Promise<ActionResult<T>>`

Never throws. The exception is Next.js control flow (`redirect`, `notFound`, `forbidden`, `unauthorized`), which passes through as usual.

```ts
type ActionResult<T> =
  | { success: true; data: T }
  | {
      success: false;
      error: {
        code: string;
        message: string;
        fieldErrors?: Record<string, string[]>;
      };
    };
```

| Thrown                        | Result `code`                   | `message`                                               |
| ----------------------------- | ------------------------------- | ------------------------------------------------------- |
| bad input                     | `VALIDATION_ERROR`              | `"Invalid input"` + `fieldErrors`                       |
| `new ActionError(msg, code?)` | `code` (default `ACTION_ERROR`) | `msg`                                                   |
| anything else                 | `INTERNAL_ERROR`                | `"Something went wrong"` (real error goes to `onError`) |

Why not throw? In production, Next.js hides the message of any error thrown from a server action. Returning a result is the reliable way to get messages and field errors to the client. `fieldErrors` keys are dot paths (`"address.city"`, `"tags.0"`). Form-level issues use `"_root"`.

A mutation accepts an object, `FormData` (`<form action={createPost}>`), or `(prevState, formData)` (`useActionState`).

## Caching with `"use cache"`

`"use cache"` is a compiler directive, so you write it yourself as the first line of a `.query()` handler. The package never applies it for you.

**The handler's whole argument, `{ input, ctx }`, becomes the cache key**, including fields the handler never reads. That has two consequences:

1. **`ctx` must be plain data**: strings, numbers, plain objects, arrays, dates. No db clients, class instances, or functions. In development the package warns once per query if it finds one.
2. **Per-user `ctx` means a per-user cache.** If `auth` puts `user` in `ctx`, an inline-cached query on `authedFn` is cached per user, even for public data.

So use the pattern that fits:

```ts
// Public data → inline cache on the base fn (ctx is {})
export const getPost = fn.input(schema).query(async ({ input }) => {
  "use cache";
  // ...
});

// Anything behind auth → separate cached function, pass only what it needs
export const getMyDrafts = authedFn.query(async ({ ctx }) =>
  getDraftsCached(ctx.user.id),
);

async function getDraftsCached(userId: string) {
  "use cache";
  cacheTag(`drafts-${userId}`);
  cacheLife("minutes");
  return db.post.findMany({ where: { authorId: userId, published: false } });
}
```

**Middleware runs outside the cache.** Only the handler body is cached, so middleware and validation run on every call and auth checks are never served from cache. The flip side: anything slow or uncached in middleware runs every time, even when the handler is a cache hit. In a component Next prerenders, that shows up as "Next.js encountered uncached data during prerendering". Fix it the same way as any uncached read:

- Middleware that reads `cookies()` or `headers()` (real auth) makes the query request-specific, so render the component that calls it inside `<Suspense>`.
- Middleware that fetches data that is the same for everyone: move that fetch into its own `"use cache"` function and call it from the middleware.

Don't use `"use cache"` in mutations.

## Notes

- **Server-only.** The package imports `server-only`, so importing it from a Client Component fails at build time. Client Components should import mutations from a `"use server"` file.
- **Deterministic.** The wrapper never calls `Date.now()`, `Math.random()`, `crypto`, `cookies()`, or `headers()`, so it doesn't trigger Cache Components prerender errors.
- **Validation libraries tested:** Zod 4, Valibot 1, ArkType.

## Contributing

```bash
npm install
npm run check   # typecheck + tests + build
```

Development uses Node 22+ and TypeScript 7. The build uses [tsdown](https://tsdown.dev). Type declarations are generated by Oxc's isolated declarations, so `isolatedDeclarations` is on in `tsconfig.json`. That means exported functions need explicit parameter and return types, and `npm run typecheck` will tell you when one is missing. Consumers can use any TypeScript version.

`examples/next-app` is a real Next.js 16 app with Cache Components. It builds against the packed package and runs end-to-end browser checks in CI.

## License

MIT
