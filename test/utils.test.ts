import { describe, expect, it } from "vitest";
import { findUnserializable, formDataToObject } from "../src/utils";
import { ActionError, ValidationError, toFieldErrors } from "../src/errors";

describe("formDataToObject", () => {
  it("maps single and repeated keys, drops $ACTION_ fields", () => {
    const fd = new FormData();
    fd.append("title", "Hello");
    fd.append("tags", "a");
    fd.append("tags", "b");
    fd.append("$ACTION_ID_abc", "");
    fd.append("$ACTION_REF_1", "");
    expect(formDataToObject(fd)).toEqual({ title: "Hello", tags: ["a", "b"] });
  });

  it("keeps File values", () => {
    const fd = new FormData();
    const file = new File(["x"], "a.txt");
    fd.append("avatar", file);
    expect(formDataToObject(fd).avatar).toBeInstanceOf(File);
  });
});

describe("toFieldErrors", () => {
  it("joins paths, supports PathSegment objects, groups messages, uses _root", () => {
    expect(
      toFieldErrors([
        { message: "Too short", path: ["title"] },
        { message: "Required", path: ["title"] },
        { message: "Bad city", path: [{ key: "address" }, "city"] },
        { message: "Bad tag", path: ["tags", 0] },
        { message: "Form invalid" },
        { message: "Also root", path: [] },
      ]),
    ).toEqual({
      title: ["Too short", "Required"],
      "address.city": ["Bad city"],
      "tags.0": ["Bad tag"],
      _root: ["Form invalid", "Also root"],
    });
  });
});

describe("errors", () => {
  it("ValidationError exposes issues and fieldErrors", () => {
    const err = new ValidationError([{ message: "Required", path: ["id"] }]);
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("ValidationError");
    expect(err.fieldErrors).toEqual({ id: ["Required"] });
  });

  it("ActionError defaults code", () => {
    expect(new ActionError("nope").code).toBe("ACTION_ERROR");
    expect(new ActionError("taken", "TITLE_TAKEN").code).toBe("TITLE_TAKEN");
  });
});

describe("findUnserializable", () => {
  it("accepts plain data", () => {
    const ctx = {
      user: { id: "1", roles: ["admin"], createdAt: new Date(), meta: null, n: 1n },
      tags: new Set(["a"]),
      map: new Map([["k", { v: 1 }]]),
      bytes: new Uint8Array([1]),
      nothing: undefined,
      bare: Object.create(null) as object,
    };
    expect(findUnserializable(ctx, "ctx")).toBeNull();
  });

  it("flags functions and class instances with their path", () => {
    class Db {
      query() {}
    }
    expect(findUnserializable({ db: new Db() }, "ctx")).toBe("ctx.db");
    expect(findUnserializable({ user: { log: () => {} } }, "ctx")).toBe("ctx.user.log");
    expect(findUnserializable({ list: [1, () => {}] }, "ctx")).toBe("ctx.list[1]");
    expect(findUnserializable({ s: Symbol("x") }, "ctx")).toBe("ctx.s");
  });

  it("handles cycles", () => {
    const a: Record<string, unknown> = { x: 1 };
    a.self = a;
    expect(findUnserializable(a, "ctx")).toBeNull();
  });
});
