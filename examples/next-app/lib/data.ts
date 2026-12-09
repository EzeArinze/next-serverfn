import { z } from "zod";
import { notFound } from "next/navigation";
import { cacheLife, cacheTag } from "next/cache";
import { authedFn, fn } from "./fn";
import { db } from "./db";

// Inline "use cache" inside the handler, no input
export const getLatestPosts = fn.query(async () => {
  "use cache";
  cacheTag("posts");
  cacheLife("hours");
  return { posts: db.posts(), generatedAt: Date.now() };
});

// Inline "use cache" with validated input
export const getPost = fn.input(z.object({ id: z.string() })).query(async ({ input }) => {
  "use cache";
  cacheTag(`post-${input.id}`);
  cacheLife("hours");
  const post = db.post(input.id);
  if (!post) notFound();
  return { post, generatedAt: Date.now() };
});

// Per-user: middleware reads cookies outside the cache, separate cached fn
export const getMyPosts = authedFn.query(async ({ ctx }) => getMyPostsCached(ctx.user.id));

async function getMyPostsCached(userId: string) {
  "use cache";
  cacheTag(`user-posts-${userId}`);
  cacheLife("minutes");
  return { userId, posts: db.posts().filter((p) => p.authorId === userId), generatedAt: Date.now() };
}
