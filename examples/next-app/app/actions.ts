"use server";
import { z } from "zod";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { ActionError } from "next-serverfn";
import { authedFn } from "@/lib/fn";
import { db } from "@/lib/db";

export const createPost = authedFn
  .input(
    z.object({
      title: z.string().min(3, "Title must be at least 3 characters"),
    }),
  )
  .mutation(async ({ input, ctx }) => {
    if (input.title.toLowerCase() === "taken")
      throw new ActionError("That title is already taken", "TITLE_TAKEN");
    if (input.title === "boom") throw new Error("secret db failure");
    const post = db.create(input.title, ctx.user.id);
    updateTag("posts");
    updateTag(`user-posts-${ctx.user.id}`);
    redirect(`/posts/${post.id}`);
  });
