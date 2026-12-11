import { cookies } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { ActionError, createMiddleware, serverFn } from "next-serverfn";

// Runs before the handler: reads the cookie and adds `user` to ctx
export const auth = createMiddleware(async ({ next }) => {
  const userId = (await cookies()).get("user")?.value;
  if (!userId) redirect("/login");
  return next({ ctx: { user: { id: userId } } });
});

// Wraps the handler: turns low-level db errors into user-safe ActionErrors
export const mapDbErrors = createMiddleware(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    unstable_rethrow(error); // let redirect()/notFound() through
    if (error instanceof Error && error.message.includes("unique constraint")) {
      throw new ActionError("A post with that title already exists", "DUPLICATE");
    }
    throw error;
  }
});

export const fn = serverFn();
export const authedFn = fn.use(auth);
