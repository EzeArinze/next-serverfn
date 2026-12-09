import Link from "next/link";
import { getLatestPosts } from "@/lib/data";

export default async function Home() {
  const { posts, generatedAt } = await getLatestPosts();
  return (
    <main>
      <h1>Posts</h1>
      <p id="generated">{generatedAt}</p>
      <ul>{posts.map((p) => <li key={p.id}><Link href={`/posts/${p.id}`}>{p.title}</Link></li>)}</ul>
      <Link href="/new">New post</Link>
    </main>
  );
}
