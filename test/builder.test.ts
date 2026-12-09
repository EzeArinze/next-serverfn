import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import * as v from "valibot";
import { type } from "arktype";
import { notFound, redirect } from "next/navigation";
import { ActionError, ValidationError, createMiddleware, serverFn } from "../src/index";

const fn = serverFn();

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("middleware / ctx", () => {
  it("ctx is {} without middleware", async () => {
    const q = fn.query(({ ctx }) => ctx);
    expect(await q()).toEqual({});
  });

  it("merges middleware results in order; void middleware leaves ctx unchanged", async () => {
    const order: string[] = [];
    const auth = createMiddleware(() => {
      order.push("auth");
      return { user: { id: "u1", role: "admin" as const } };
    });
    const q = fn
      .use(auth)
      .use(({ ctx }) => {
        order.push("guard");
        expect(ctx.user.id).toBe("u1");
      })
      .use(async ({ ctx }) => {
        order.push("org");
        return { orgId: `org-of-${ctx.user.id}` };
      })
      .query(({ ctx }) => ctx);

    expect(await q()).toEqual({ user: { id: "u1", role: "admin" }, orgId: "org-of-u1" });
    expect(order).toEqual(["auth", "guard", "org"]);
  });

  it("runs middleware before validation", async () => {
    const q = fn
      .use(() => {
        throw new Error("unauthorized");
      })
      .input(z.object({ id: z.string() }))
      .query(() => "never");
    // bad input, but the middleware error wins
    await expect(q({ id: 1 as unknown as string })).rejects.toThrow("unauthorized");
  });

  it("builders are immutable", async () => {
    const base = fn.use(() => ({ a: 1 }));
    base.use(() => ({ b: 2 }));
    expect(await base.query(({ ctx }) => ctx)()).toEqual({ a: 1 });
  });

  it("runs middleware fresh on every call", async () => {
    let n = 0;
    const q = fn.use(() => ({ n: ++n })).query(({ ctx }) => ctx.n);
    expect(await q()).toBe(1);
    expect(await q()).toBe(2);
  });
});

describe("query", () => {
  const getPost = fn
    .input(z.object({ id: z.string().min(1), page: z.coerce.number().default(1) }))
    .query(({ input }) => ({ ...input, title: `Post ${input.id}` }));

  it("returns validated, transformed input", async () => {
    expect(await getPost({ id: "42" })).toEqual({ id: "42", page: 1, title: "Post 42" });
  });

  it("throws ValidationError with fieldErrors", async () => {
    const err = await getPost({ id: "" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ValidationError);
    expect((err as ValidationError).fieldErrors.id).toHaveLength(1);
  });

  it("works without input", async () => {
    const q = fn.query(({ input }) => input);
    expect(await q()).toBeUndefined();
  });

  it("propagates handler errors and Next.js control flow untouched", async () => {
    await expect(fn.query(() => notFound())()).rejects.toMatchObject({ digest: expect.stringContaining("404") });
    await expect(fn.query(() => redirect("/login"))()).rejects.toMatchObject({
      digest: expect.stringContaining("NEXT_REDIRECT"),
    });
    await expect(fn.query(() => Promise.reject(new Error("db down")))()).rejects.toThrow("db down");
  });

  it("supports Valibot and ArkType", async () => {
    const vq = fn.input(v.object({ id: v.string() })).query(({ input }) => input.id);
    const aq = fn.input(type({ id: "string" })).query(({ input }) => input.id);
    expect(await vq({ id: "v" })).toBe("v");
    expect(await aq({ id: "a" })).toBe("a");
    await expect(vq({ id: 1 as unknown as string })).rejects.toBeInstanceOf(ValidationError);
    await expect(aq({ id: 1 as unknown as string })).rejects.toBeInstanceOf(ValidationError);
  });

  it("supports async schemas", async () => {
    const q = fn
      .input(z.object({ slug: z.string().refine(async (s) => s !== "taken", "Taken") }))
      .query(({ input }) => input.slug);
    expect(await q({ slug: "free" })).toBe("free");
    await expect(q({ slug: "taken" })).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("dev warning for non-serializable ctx", () => {
  class Db {}

  it("warns once in development, with the offending path", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const q = fn.use(() => ({ db: new Db() })).query(() => 1);
    await q();
    await q();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain("ctx.db");
  });

  it("is silent for plain ctx, in production, or when disabled", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("NODE_ENV", "development");
    await fn.use(() => ({ user: { id: "1" } })).query(() => 1)();
    await serverFn({ devWarnings: false }).use(() => ({ db: new Db() })).query(() => 1)();
    vi.stubEnv("NODE_ENV", "production");
    await fn.use(() => ({ db: new Db() })).query(() => 1)();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("mutation", () => {
  const schema = z.object({ title: z.string().min(3), tags: z.array(z.string()).default([]) });

  it("returns success with data from an object", async () => {
    const m = fn.input(schema).mutation(({ input }) => ({ saved: input.title }));
    expect(await m({ title: "Hello" })).toEqual({ success: true, data: { saved: "Hello" } });
  });

  it("accepts FormData directly (form action) and as (prevState, formData) (useActionState)", async () => {
    const m = fn.input(schema).mutation(({ input }) => input);
    const fd = new FormData();
    fd.append("title", "Hello");
    fd.append("tags", "a");
    fd.append("tags", "b");
    fd.append("$ACTION_ID_x", "");
    const expected = { success: true, data: { title: "Hello", tags: ["a", "b"] } };
    expect(await m(fd)).toEqual(expected);
    expect(await m(null, fd)).toEqual(expected);
    expect(await m({ success: false, error: { code: "X", message: "prev" } }, fd)).toEqual(expected);
  });

  it("returns VALIDATION_ERROR with fieldErrors", async () => {
    const m = fn.input(schema).mutation(() => "never");
    const res = await m({ title: "x" });
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.code).toBe("VALIDATION_ERROR");
      expect(res.error.fieldErrors?.title).toHaveLength(1);
    }
  });

  it("returns ActionError message and code, from handler or middleware", async () => {
    const m = fn.mutation(() => {
      throw new ActionError("Title taken", "TITLE_TAKEN");
    });
    expect(await m()).toEqual({ success: false, error: { code: "TITLE_TAKEN", message: "Title taken" } });

    const guarded = fn
      .use(() => {
        throw new ActionError("Not allowed", "FORBIDDEN");
      })
      .mutation(() => "never");
    expect(await guarded()).toEqual({ success: false, error: { code: "FORBIDDEN", message: "Not allowed" } });
  });

  it("masks unexpected errors and reports them to onError (default console.error)", async () => {
    const secret = new Error("password=hunter2");
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await fn.mutation(() => {
      throw secret;
    })();
    expect(res).toEqual({ success: false, error: { code: "INTERNAL_ERROR", message: "Something went wrong" } });
    expect(JSON.stringify(res)).not.toContain("hunter2");
    expect(err).toHaveBeenCalledWith(secret);

    const onError = vi.fn();
    await serverFn({ onError }).mutation(() => {
      throw secret;
    })();
    expect(onError).toHaveBeenCalledWith(secret);
  });

  it("does not call onError for expected errors", async () => {
    const onError = vi.fn();
    const m = serverFn({ onError }).input(schema).mutation(() => {
      throw new ActionError("nope");
    });
    await m({ title: "x" });
    await m({ title: "valid" });
    expect(onError).not.toHaveBeenCalled();
  });

  it("lets redirect() and notFound() through (from handler and middleware)", async () => {
    const r = fn.mutation(() => redirect("/posts/1"));
    await expect(r()).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });

    const nf = fn
      .use(() => {
        notFound();
      })
      .mutation(() => "never");
    await expect(nf()).rejects.toMatchObject({ digest: expect.stringContaining("404") });
  });

  it("works without input, ignoring any FormData sent", async () => {
    const m = fn.mutation(({ input }) => input ?? "none");
    expect(await m()).toEqual({ success: true, data: "none" });
    expect(await m(new FormData())).toEqual({ success: true, data: "none" });
  });
});
