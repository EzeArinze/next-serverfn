import { Suspense } from "react";
import { getPost } from "@/lib/data";

export async function generateStaticParams() { return [{ id: "1" }]; }

async function PostView({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { post } = await getPost({ id });
  return <h1 id="title">{post.title}</h1>;
}

export default function Page({ params }: PageProps<"/posts/[id]">) {
  return <Suspense fallback={<p>Loading…</p>}><PostView params={params} /></Suspense>;
}
