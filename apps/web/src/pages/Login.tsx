import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { ApiError } from "../lib/api";
import { retentionCopy } from "../lib/demo";
import { useSession } from "../lib/session";

/** The sign-in screen. It says what signing in buys you, because a visitor who
 * arrived from a shared link may only ever want to read. */
export default function Login() {
  const navigate = useNavigate();
  const { session, signIn } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  if (session?.user) {
    return (
      <div className="mx-auto max-w-md px-4 py-10">
        <h1 className="text-xl font-semibold text-white">Signed in</h1>
        <p className="mt-2 text-sm text-mist-400">
          You are signed in as {session.user.email}.
        </p>
        <div className="mt-5 flex gap-2">
          <Link to="/" className="btn btn-primary px-3 py-2">
            Back to the dashboard
          </Link>
        </div>
      </div>
    );
  }

  const error = signIn.error;
  const message =
    error instanceof ApiError
      ? error.message
      : error
        ? "could not sign in, try again"
        : null;

  return (
    <div className="mx-auto flex max-w-md flex-col px-4 py-8 sm:py-14">
      <div className="panel p-5 sm:p-6">
        <h1 className="text-[22px] font-semibold tracking-tight text-white">Sign in</h1>
        <p className="mt-1.5 text-sm text-mist-400">
          Reading is open to anyone with the link. Writing, which means creating a
          requisition, ingesting a CV or moving a candidate, needs an account.
        </p>

        <p className="mt-3 rounded-control border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-2xs text-amber-400">
          A public demo on made-up candidates. Anyone with the link can read
          everything here, so do not upload a real CV.{" "}
          {retentionCopy(session?.upload_retention_hours)}
        </p>

        <form
          className="mt-5 flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            signIn.mutate(
              { email: email.trim(), password },
              { onSuccess: () => navigate("/") },
            );
          }}
        >
          <div>
            <label htmlFor="email" className="label mb-1 block">
              Username
            </label>
            <input
              id="email"
              name="email"
              type="text"
              inputMode="text"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="w-full rounded-control border border-ink-700 bg-ink-850 px-3 py-2 text-sm text-mist-100 outline-none focus:border-iris-400"
            />
          </div>
          <div>
            <label htmlFor="password" className="label mb-1 block">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="w-full rounded-control border border-ink-700 bg-ink-850 px-3 py-2 text-sm text-mist-100 outline-none focus:border-iris-400"
            />
          </div>

          {message ? (
            <p role="alert" className="rounded-control border border-rose-400/40 bg-rose-400/10 px-3 py-2 text-xs text-rose-400">
              {message}
            </p>
          ) : null}

          <button
            type="submit"
            className="btn btn-primary justify-center py-2 text-sm"
            disabled={signIn.isPending}
          >
            {signIn.isPending ? "Signing in…" : "Sign in"}
          </button>
        </form>

        {session?.read_only ? (
          <p className="mt-4 rounded-control border border-ink-700 bg-ink-850 px-3 py-2 text-2xs text-mist-400">
            This instance is a read-only demo, so even a signed-in account cannot
            change anything here.
          </p>
        ) : null}
      </div>

      <Link to="/" className="mt-4 text-center text-2xs text-mist-500 hover:text-mist-100">
        Keep reading without an account
      </Link>
    </div>
  );
}
