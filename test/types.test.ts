// Type-level tests: checked by `tsc --noEmit` (npm run typecheck). Bodies never run.
import { describe, expectTypeOf, it } from "vitest";
import { useActionState } from "react";
import { z } from "zod";
import { type ActionResult, type MiddlewareOptions, createMiddleware, serverFn } from "../src/index";
import { redirect } from "next/navigation";

type User = { id: string; role: "admin" | "user" };
const fn = serverFn();
const auth = createMiddleware(async ({ next }) => next({ ctx: { user: { id: "1", role: "admin" } as User } }));
const authedFn = fn.use(auth);

describe("types", () => {
  it.skip("ctx accumulates through .use() and next({ ctx })", () => {
    fn.query(({ ctx }) => expectTypeOf(ctx).toEqualTypeOf<{}>());
    authedFn.query(({ ctx }) => expectTypeOf(ctx).toEqualTypeOf<{ user: User }>());
    authedFn
      .use(async ({ next }) => next()) // guard / wrapper: no change
      .use(async ({ ctx, next }) => next({ ctx: { orgId: ctx.user.id } }))
      .query(({ ctx }) => expectTypeOf(ctx).toEqualTypeOf<{ user: User; orgId: string }>());

    // later ctx overrides earlier keys
    fn.use(async ({ next }) => next({ ctx: { v: 1 } }))
      .use(async ({ next }) => next({ ctx: { v: "s" } }))
      .query(({ ctx }) => expectTypeOf(ctx).toEqualTypeOf<{ v: string }>());

    // branches that redirect/throw don't affect the inferred ctx
    fn.use(async ({ next }) => {
      const s = Math.random() > 0.5 ? { id: "1" } : null;
      if (!s) redirect("/login");
      return next({ ctx: { session: s } });
    }).query(({ ctx }) => expectTypeOf(ctx).toEqualTypeOf<{ session: { id: string } }>());

    // next() result exposes data as unknown
    fn.use(async ({ next }) => {
      const r = await next();
      expectTypeOf(r.data).toEqualTypeOf<unknown>();
      return r;
    });

    // reusable middleware that requires upstream ctx
    const needsUser = createMiddleware(async ({ ctx, next }: MiddlewareOptions<{ user: User }>) =>
      next({ ctx: { isAdmin: ctx.user.role === "admin" } }),
    );
    authedFn.use(needsUser).query(({ ctx }) => expectTypeOf(ctx.isAdmin).toEqualTypeOf<boolean>());
    // @ts-expect-error base fn has no user in ctx
    fn.use(needsUser);

    // @ts-expect-error middleware must return next()'s result, not a plain object
    fn.use(async () => ({ user: "x" }));
    // @ts-expect-error forgetting to return next()
    fn.use(async ({ next }) => {
      await next();
    });
  });

  it.skip("query args follow the schema", async () => {
    const noInput = fn.query(() => 1);
    expectTypeOf(noInput).parameters.toEqualTypeOf<[]>();
    expectTypeOf(await noInput()).toEqualTypeOf<number>();
    // @ts-expect-error no input allowed
    noInput({});

    const getPost = fn.input(z.object({ id: z.string(), page: z.coerce.number().default(1) })).query(({ input }) => {
      expectTypeOf(input).toEqualTypeOf<{ id: string; page: number }>(); // output type (default applied)
      return { title: "x" };
    });
    expectTypeOf(await getPost({ id: "1" })).toEqualTypeOf<{ title: string }>();
    // @ts-expect-error id required
    getPost({});
    // @ts-expect-error input required
    getPost();

    const optional = fn.input(z.object({ q: z.string() }).optional()).query(({ input }) => input?.q);
    optional();
  });

  it.skip("mutation returns ActionResult and accepts object or FormData", async () => {
    const create = authedFn.input(z.object({ title: z.string() })).mutation(({ input, ctx }) => {
      expectTypeOf(input).toEqualTypeOf<{ title: string }>();
      expectTypeOf(ctx.user).toEqualTypeOf<User>();
      return { id: "1" };
    });
    const res = await create({ title: "x" });
    expectTypeOf(res).toEqualTypeOf<ActionResult<{ id: string }>>();
    if (res.success) expectTypeOf(res.data).toEqualTypeOf<{ id: string }>();
    else expectTypeOf(res.error.fieldErrors).toEqualTypeOf<Record<string, string[]> | undefined>();
    await create(new FormData());
    // @ts-expect-error wrong input shape
    await create({ title: 1 });

    const noInput = fn.mutation(() => true);
    await noInput();
    await noInput(new FormData());
  });

  it.skip("mutation works with useActionState", () => {
    const create = fn.input(z.object({ title: z.string() })).mutation(() => ({ id: "1" }));
    const [state, formAction] = useActionState(create, null);
    expectTypeOf(state).toEqualTypeOf<ActionResult<{ id: string }> | null>();
    expectTypeOf(formAction).toBeCallableWith(new FormData());
  });
});
