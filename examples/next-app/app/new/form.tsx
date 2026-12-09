"use client";
import { useActionState } from "react";
import { createPost } from "../actions";

export function NewPostForm() {
  const [state, formAction, pending] = useActionState(createPost, null);
  return (
    <form action={formAction}>
      <input name="title" id="title" />
      {state?.success === false && <p id="error" data-code={state.error.code}>{state.error.fieldErrors?.title?.[0] ?? state.error.message}</p>}
      <button disabled={pending} id="submit">Publish</button>
    </form>
  );
}
