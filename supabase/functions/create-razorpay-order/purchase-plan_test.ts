import { isPurchasablePlan } from "./purchase-plan.ts";

Deno.test("only active plans are purchasable", () => {
  if (
    !isPurchasablePlan({ is_active: true }) ||
    isPurchasablePlan({ is_active: false }) ||
    isPurchasablePlan(null)
  ) {
    throw new Error("Expected disabled or missing plans to be rejected");
  }
});