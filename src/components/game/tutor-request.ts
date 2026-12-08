/**
 * Starts one tutor computation for an effect and returns its cleanup.
 * Results, errors and the loading flag are ignored once the effect is cleaned up.
 */
export function startTutorRequest<R>({ compute, cancel, setLoading, onResponse, onError }: {
  compute: () => Promise<R>;
  cancel: () => void;
  setLoading: (loading: boolean) => void;
  onResponse: (response: R) => void;
  onError: (error: unknown) => void;
}): () => void {
  let cancelled = false;
  setLoading(true);
  void compute()
    .then((response) => { if (!cancelled) onResponse(response); })
    .catch((error) => { if (!cancelled) onError(error); })
    .finally(() => { if (!cancelled) setLoading(false); });
  return () => {
    cancelled = true;
    cancel();
  };
}
