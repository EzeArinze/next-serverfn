import { describe, expect, it } from "vitest";
import { type Middleware, runChain } from "../src/chain";

const inner = async (ctx: Record<string, unknown>) => ({ seen: ctx });

describe("runChain", () => {
  it("with no middleware, calls inner with {}", async () => {
    expect(await runChain([], inner)).toEqual({ seen: {} });
  });

  it("runs in onion order and merges ctx", async () => {
    const log: string[] = [];
    const a: Middleware<any, any> = async ({ next }) => {
      log.push("a:before");
      const r = await next({ ctx: { a: 1, shared: "a" } });
      log.push("a:after");
      return r;
    };
    const b: Middleware<any, any> = async ({ ctx, next }) => {
      log.push(`b:before(a=${ctx.a})`);
      const r = await next({ ctx: { b: 2, shared: "b" } });
      log.push("b:after");
      return r;
    };
    const out = await runChain([a, b], async (ctx) => {
      log.push("inner");
      return ctx;
    });
    expect(out).toEqual({ a: 1, b: 2, shared: "b" });
    expect(log).toEqual(["a:before", "b:before(a=1)", "inner", "b:after", "a:after"]);
  });

  it("next() without args keeps ctx; result.data exposes the inner value", async () => {
    let data: unknown;
    const spy: Middleware<any, any> = async ({ next }) => {
      const r = await next();
      data = r.data;
      return r;
    };
    expect(await runChain([spy], async () => 42)).toBe(42);
    expect(data).toBe(42);
  });

  it("does not leak ctx between calls", async () => {
    const mw: Middleware<any, any> = async ({ ctx, next }) => next({ ctx: { count: ((ctx.count as number) ?? 0) + 1 } });
    expect(await runChain([mw], inner)).toEqual({ seen: { count: 1 } });
    expect(await runChain([mw], inner)).toEqual({ seen: { count: 1 } });
  });

  it("lets middleware catch inner errors and rethrow something else", async () => {
    const mapper: Middleware<any, any> = async ({ next }) => {
      try {
        return await next();
      } catch (e) {
        throw new Error(`mapped: ${(e as Error).message}`);
      }
    };
    await expect(runChain([mapper], async () => Promise.reject(new Error("db")))).rejects.toThrow("mapped: db");
  });

  it("stops the chain when middleware throws before next()", async () => {
    let ran = false;
    const guard: Middleware<any, any> = async () => {
      throw new Error("denied");
    };
    await expect(runChain([guard], async () => (ran = true))).rejects.toThrow("denied");
    expect(ran).toBe(false);
  });

  describe("misuse is reported clearly", () => {
    it("returning without calling next()", async () => {
      const bad = (async () => undefined) as unknown as Middleware<any, any>;
      await expect(runChain([bad], inner)).rejects.toThrow("#1 returned without calling next()");
    });

    it("calling next() but forgetting to return it", async () => {
      const bad = (async ({ next }: { next: () => Promise<unknown> }) => {
        await next();
      }) as unknown as Middleware<any, any>;
      await expect(runChain([bad], inner)).rejects.toThrow("#1 must return the result of next()");
    });

    it("returning a different value", async () => {
      const bad = (async ({ next }: { next: () => Promise<object> }) => ({ ...(await next()) })) as unknown as Middleware<any, any>;
      await expect(runChain([bad], inner)).rejects.toThrow("must return the result of next()");
    });

    it("calling next() twice", async () => {
      const ok: Middleware<any, any> = async ({ next }) => next();
      const bad: Middleware<any, any> = async ({ next }) => {
        await next();
        return next();
      };
      await expect(runChain([ok, bad], inner)).rejects.toThrow("next() was called more than once in middleware #2");
    });

    it("swallowing an inner error and returning nothing", async () => {
      const bad = (async ({ next }: { next: () => Promise<unknown> }) => {
        try {
          return await next();
        } catch {
          return undefined;
        }
      }) as unknown as Middleware<any, any>;
      await expect(runChain([bad], async () => Promise.reject(new Error("x")))).rejects.toThrow(
        "must return the result of next()",
      );
    });
  });
});
