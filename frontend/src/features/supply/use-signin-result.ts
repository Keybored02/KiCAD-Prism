import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";

const REASONS: Record<string, string> = {
  denied: "DigiKey denied access",
  expired: "Sign-in expired. Start it again.",
  wrong_person: "Started by another person",
  no_code: "DigiKey sent no code",
  no_tokens: "DigiKey issued no tokens",
  refused: "DigiKey refused the sign-in",
  unreadable: "Could not read the credentials",
};

/**
 * After a DigiKey sign-in the server sends the browser back with `signin=ok` or `signin=failed&reason=<code>`.
 * The wording is fixed here, never taken from the address. Say how it went once, then take the result out of the
 * address so a reload does not say it again.
 */
export function useSigninResult(): void {
  const [searchParams, setSearchParams] = useSearchParams();
  const result = searchParams.get("signin");
  const reason = searchParams.get("reason") ?? "";

  useEffect(() => {
    if (!result) return;
    if (result === "ok") toast.success("Signed in at DigiKey", undefined);
    else {
      const message = REASONS[reason];
      toast.error("DigiKey sign-in failed", message ? { description: message } : undefined);
    }
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete("signin");
      next.delete("reason");
      return next;
    }, { replace: true });
  }, [result, reason, setSearchParams]);
}
