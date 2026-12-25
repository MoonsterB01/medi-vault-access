interface RazorpayOrderLike {
  id: string;
  status: string;
  amount: number;
  currency: string;
  notes?: Record<string, unknown>;
}

export function matchesPaidOrderIdentity(
  order: RazorpayOrderLike,
  expected: { orderId: string; userId: string; planId: string; billingCycle: string },
): boolean {
  return order.id === expected.orderId &&
    order.status === "paid" &&
    order.notes?.user_id === expected.userId &&
    order.notes?.plan_id === expected.planId &&
    order.notes?.billing_cycle === expected.billingCycle;
}

export function matchesPaidOrderAmount(order: RazorpayOrderLike, expectedAmount: number): boolean {
  return order.currency === "INR" && order.amount === expectedAmount;
}