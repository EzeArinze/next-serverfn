import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createMiddleware, serverFn } from "next-serverfn";

export const auth = createMiddleware(async () => {
  const userId = (await cookies()).get("user")?.value;
  if (!userId) redirect("/login");
  return { user: { id: userId } };
});

export const fn = serverFn();
export const authedFn = fn.use(auth);
