import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api, setSessionToken, type Session } from "./api";

const KEY = ["session"] as const;

/** Who is signed in, and whether this instance accepts writes at all. The
 * cockpit reads it from one place so a write button and the banner above it can
 * never disagree about whether the click will be refused. */
export function useSession() {
  const client = useQueryClient();
  const query = useQuery<Session>({
    queryKey: KEY,
    queryFn: api.session,
    staleTime: 30_000,
    retry: 1,
  });

  const signIn = useMutation({
    mutationFn: ({ email, password }: { email: string; password: string }) =>
      api.login(email, password),
    onSuccess: (result) => {
      setSessionToken(result.token);
      void client.invalidateQueries();
    },
  });

  const signOut = async () => {
    await api.logout().catch(() => undefined);
    setSessionToken(null);
    await client.invalidateQueries();
  };

  return {
    session: query.data,
    loading: query.isLoading,
    error: query.error,
    signIn,
    signOut,
    canWrite: Boolean(query.data?.user) && !query.data?.read_only,
  };
}
