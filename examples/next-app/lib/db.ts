// Fake in-memory "database"
export type Post = { id: string; title: string; authorId: string };
const g = globalThis as unknown as { posts?: Post[]; reads?: number };
g.posts ??= [{ id: "1", title: "Hello world", authorId: "u1" }];
g.reads ??= 0;
export const db = {
  posts: () => { g.reads!++; return [...g.posts!]; },
  post: (id: string) => { g.reads!++; return g.posts!.find((p) => p.id === id) ?? null; },
  create: (title: string, authorId: string) => {
    const post = { id: String(g.posts!.length + 1), title, authorId };
    g.posts!.push(post);
    return post;
  },
};
