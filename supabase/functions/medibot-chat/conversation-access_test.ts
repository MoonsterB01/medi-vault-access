import { isConversationOwnedByCaller } from "./conversation-access.ts";

Deno.test("allows only the caller's conversation for the selected patient", () => {
  if (!isConversationOwnedByCaller({ user_id: "user-1", patient_id: "patient-1" }, "user-1", "patient-1")) {
    throw new Error("Expected the caller's own patient conversation to be allowed");
  }
});

Deno.test("rejects another user's, another patient's, and missing conversations", () => {
  if (
    isConversationOwnedByCaller({ user_id: "user-2", patient_id: "patient-1" }, "user-1", "patient-1") ||
    isConversationOwnedByCaller({ user_id: "user-1", patient_id: "patient-2" }, "user-1", "patient-1") ||
    isConversationOwnedByCaller(null, "user-1", "patient-1")
  ) {
    throw new Error("Expected foreign and missing conversations to be rejected");
  }
});