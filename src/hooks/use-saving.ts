import { useMutation, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { toast } from "sonner";

/** Saves something, reads the page's data again, and says what happened. */
export function useSaving<V = void>(
  queryKey: QueryKey,
  run: (vars: V) => Promise<{ message: string }>,
  onDone?: () => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: async (done) => {
      await queryClient.invalidateQueries({ queryKey });
      onDone?.();
      toast.success(done.message);
    },
    onError: (error: Error) => toast.error(error.message),
  });
}
