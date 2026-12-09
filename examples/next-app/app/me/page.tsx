import { Suspense } from "react";
import { getMyPosts } from "@/lib/data";

async function Mine() {
  const { userId, posts } = await getMyPosts();
  return <p id="mine">{userId}: {posts.length} posts</p>;
}
export default function Page() { return <main><Suspense fallback={<p>Loading…</p>}><Mine /></Suspense></main>; }
