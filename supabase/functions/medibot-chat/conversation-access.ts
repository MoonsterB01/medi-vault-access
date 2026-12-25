export function isConversationOwnedByCaller(
  conversation: { user_id: string; patient_id: string } | null,
  callerId: string,
  patientId: string,
): boolean {
  return conversation?.user_id === callerId && conversation.patient_id === patientId;
}