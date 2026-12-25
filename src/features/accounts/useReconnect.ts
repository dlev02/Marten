import { useAction } from "../../lib/convex";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useData } from "../../lib/data";
import { startPlaidFlow } from "../../lib/plaidLinkState";
import { useTask } from "../../components/folio/ui";

/**
 * Shared Plaid update-mode launcher. Starts the flow (capturing the current
 * route as `returnTo`) before calling `onBeforeLaunch` so a caller can close
 * a Radix drawer/modal without blocking Plaid Link's pointer events.
 */
export function useReconnect() {
  const data = useData();
  const createToken = useAction(api.plaid.createLinkToken);
  const { busy, run } = useTask();

  async function reconnect(
    itemId: Id<"plaidItems">,
    products: string[],
    onBeforeLaunch?: () => void,
  ) {
    await run(async () => {
      if (!data.profile) return;
      const investment =
        !products.includes("transactions") && products.includes("investments");
      const result = await createToken({
        itemId,
        mode: investment ? "investments" : "transactions",
      });
      startPlaidFlow({
        ...result,
        kind: "update",
        itemId,
        userId: data.profile.userId,
      });
      onBeforeLaunch?.();
    });
  }

  return { busy, reconnect };
}
