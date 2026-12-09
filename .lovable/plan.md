# MediVault Email Reports Workflow

## Goal
Let a patient or trusted family member get reports into the correct person’s Health Passport by forwarding a message, setting up filtered automatic forwarding, or giving a lab the patient’s MediVault address. Keep the process understandable, private, and recoverable when an email cannot be matched or read.

## Recommended address
Give each patient a stable, short, professional address with a family-chosen label, for example `papa@in.<MediVault-domain>` or `me@in.<MediVault-domain>`. Do not put a full name, date of birth, or medical detail in the address, and do not make a long random code the memorable part. The address identifies the destination; it is not proof of who sent a message. Require sender verification or a one-tap review for untrusted senders. A branded receiving domain must be secured and configured before addresses are offered; the project currently has no custom domain.

## Patient and family workflow
1. From the signed-in dashboard, choose the family member whose records should receive email and open **Email reports** in Settings. Create or pause that person’s address; show the recipient name beside it and provide copy/share controls.
2. Offer three clear ways to use it:
   - **Send an existing report:** forward selected report emails from Gmail, Outlook, or another mailbox. This is user-selected forwarding, not inbox scanning.
   - **Forward new reports automatically:** provide short, provider-specific setup steps. The user adds MediVault’s address as a forwarding destination, completes the provider’s confirmation, and creates a narrow rule for lab/clinic senders or report-like messages with attachments. Do not recommend forwarding the entire inbox. Existing old messages are not included by a new rule, so users forward selected older reports separately.
   - **Send directly from a lab:** add the MediVault address as the report-delivery email in a lab account or share it with the lab when that lab supports a recipient email. Clearly offer forwarding as the fallback when the lab cannot send to a second address.
3. For linked family members, use the existing server-verified upload permission model. The email address is tied to exactly one patient; users must choose the correct family member before creating or sharing it. Revoking family access or pausing/rotating an address stops future intake without changing documents already saved.

## What happens when an email arrives
1. Confirm the recipient address is active and maps to one patient; validate the email and attachments, reject unsupported or oversized files safely, and deduplicate by message and attachment identity.
2. Treat a new or untrusted sender as **Needs review**. Show who sent it, when it arrived, the attachment names/previews, and the intended family member. A one-tap approval saves it; the user may trust that sender for future automatic saving. Do not infer a different patient from text in the report or silently switch family members.
3. Save supported PDFs and photos through the same medical-document storage and background-reading flow used by dashboard uploads. Show **Received**, **Saved to [person]’s records**, or a plain recovery message; keep extraction status separate from successful saving. Notify the account holder without including report contents in email notifications.
4. If the attachment is a duplicate, unreadable, password-protected, unsupported, or too large, explain what happened and offer a next step (skip duplicate, retry, upload manually, or resolve the PDF password). Do not create a misleading “saved” confirmation for a failed file.
5. Keep only the email metadata needed for routing, deduplication, troubleshooting, and an intake history. Avoid retaining full email bodies when attachments and minimal metadata are sufficient. Make intake history, sender approvals, pause, and address rotation easy to find.

## Safety and privacy boundaries
- No Gmail/Outlook inbox-wide OAuth access or background inbox reading; automatic forwarding is configured by the user in their existing mail provider.
- Never trust the visible From address alone. Verify forwarding setup and email authentication where available; quarantine uncertain mail for review. The address itself is not an authentication credential.
- Do not expose a public unauthenticated document-upload path. The current `upload-document` function requires a signed-in caller and checks patient upload permission, so email intake needs a separate provider-authenticated server path that validates the active address, recipient patient, sender/review state, and upload permission before writing files.
- Preserve the existing `medical-documents` storage bucket and asynchronous document-reading pipeline. Do not promise that labs support direct delivery or that every email provider supports automatic forwarding.

## Delivery sequence
1. **Foundation:** secure the branded inbound domain and receiving provider; create patient-bound addresses, authenticated intake, attachment validation, deduplication, review queue, intake history, and pause/rotate controls.
2. **Forwarding and lab setup:** add simple manual-forward instructions, guided Gmail/Outlook filtered-forwarding steps, confirmation status, and direct-lab setup with a manual-forward fallback.
3. **Reliability polish:** add clear failure/retry paths, sender approvals, duplicate handling, supported-format/size guidance, and synthetic end-to-end tests across owner, permitted family member, revoked access, unknown sender, and wrong-recipient cases.

## Technical details
Current app entry points are `/patient-dashboard` and `/settings`. Dashboard uploads use `src/components/DocumentUpload.tsx` and `supabase/functions/upload-document/index.ts`; that function checks signed-in ownership/family upload permission, saves into `medical-documents`, and triggers `generate-document-summary` asynchronously. No email-ingestion or forwarding implementation was found in the searched source, functions, or migrations. Build email intake as a separate server-verified channel that reuses the established storage and processing behavior without weakening the signed-in upload boundary. Keep the address/domain provider-neutral until a branded domain and inbound-email service are selected.

## Acceptance checklist
- A patient can create, copy, pause, and rotate a short readable address for the correct family member.
- Selected old reports can be manually forwarded; future matching reports can be auto-forwarded using a narrow user-created rule; direct lab delivery is offered only where supported.
- Supported attachments from an approved sender save once to the intended patient and enter existing background processing.
- Unknown senders wait for review; a wrong patient, inactive address, or revoked upload permission cannot silently add a document.
- Duplicates, password-protected files, unsupported types, size limits, and processing failures produce accurate status and a useful next step.
- No inbox-wide access is requested; intake history shows destination and outcome without exposing report contents in notifications.
