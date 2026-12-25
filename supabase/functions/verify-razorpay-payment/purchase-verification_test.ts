import { matchesPaidOrderAmount, matchesPaidOrderIdentity } from "./purchase-verification.ts";

const paidOrder = {
  id: "order-1",
  status: "paid",
  amount: 1200,
  currency: "INR",
  notes: { user_id: "user-1", plan_id: "plan-1", billing_cycle: "monthly" },
};

Deno.test("accepts a paid order for the same user, plan, cycle, and price", () => {
  if (
    !matchesPaidOrderIdentity(paidOrder, {
      orderId: "order-1", userId: "user-1", planId: "plan-1", billingCycle: "monthly",
    }) ||
    !matchesPaidOrderAmount(paidOrder, 1200)
  ) {
    throw new Error("Expected the matching paid order to be accepted");
  }
});

Deno.test("rejects a changed plan, owner, billing cycle, order, status, or amount", () => {
  if (
    matchesPaidOrderIdentity(paidOrder, { orderId: "order-1", userId: "user-1", planId: "plan-2", billingCycle: "monthly" }) ||
    matchesPaidOrderIdentity(paidOrder, { orderId: "order-1", userId: "user-2", planId: "plan-1", billingCycle: "monthly" }) ||
    matchesPaidOrderIdentity(paidOrder, { orderId: "order-2", userId: "user-1", planId: "plan-1", billingCycle: "monthly" }) ||
    matchesPaidOrderIdentity({ ...paidOrder, status: "created" }, { orderId: "order-1", userId: "user-1", planId: "plan-1", billingCycle: "monthly" }) ||
    matchesPaidOrderIdentity(paidOrder, { orderId: "order-1", userId: "user-1", planId: "plan-1", billingCycle: "yearly" }) ||
    matchesPaidOrderAmount(paidOrder, 2000) ||
    matchesPaidOrderAmount({ ...paidOrder, currency: "USD" }, 1200)
  ) {
    throw new Error("Expected mismatched payment details to be rejected");
  }
});