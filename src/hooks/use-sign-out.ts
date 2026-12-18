import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";

/** Sign the current user out, clear cached data and return to the login page. */
export function useSignOut() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    await queryClient.cancelQueries();
    queryClient.clear();

    const { error } = await supabase.auth.signOut();
    if (error) {
      toast.error("Unable to sign out. Please try again.");
      setSigningOut(false);
      return;
    }

    await navigate({ to: "/login", replace: true });
  }

  return { signOut, signingOut };
}
