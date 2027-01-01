# Android-first MediVault: isolated implementation plan

## Recommendation
Build a genuine Expo/React Native patient app, not a WebView or Capacitor wrapper. Keep the published Vite site and public repository main unchanged throughout development. Prefer an independent private project/workspace with mock-only service adapters; do not add mobile to the current project yet.

The checked working tree is clean at `32dca482173d403e0907bcab69642afbddbfcd4f`. This inspection verified source only, not the published deployment, live policies, or native behavior. No tests or Supabase calls were run.

## Supported minimum and isolation
1. In a separately approved message, perform the full supported Classic-to-TanStack Start upgrade in the chosen isolated workspace. There is no documented smaller compatibility switch: routing, React/Tailwind upgrades, SSR safety, styling, protected pages, and build configuration must be carried across. Preserve web behavior, not Vite internals.
2. Only after migration review, request Expo addition in another message. Lovable requires the project’s non-draft main version; this does not mean the repository must use Git’s default `main` branch.
3. Drafts isolate migration code from Git until accepted, but cannot contain native addition. Selecting a different synced Git branch can separate code from public main, but requires a user-controlled Git setting change and does not isolate services. Do not assume it provides a fully isolated native workspace.
4. Prefer an independent project/remix with no Git connection or a separate private repository. A remix is not automatically safe: copied production references must be disconnected before any preview runs. Verify its migration eligibility and mobile availability first. Do not provision or copy a database as part of this plan.

Migration normally classifies and moves eligible Edge Function implementations/call sites. It is therefore not automatically a frontend-only upgrade. Contract-preserving treatment of every shared function must be established before approval; stop if the supported workflow cannot retain the required external endpoints. Do not edit `supabase/functions`, apply migrations, deploy functions, or change the current service connection.

## Technical approach and Stage 1 scope
Share types, validation, patient-scope rules, and service contracts—not browser UI or the browser session. Keep the existing web client; create a native-specific client adapter for the same external Supabase Auth/database/storage/functions when production connection is separately authorized. Native needs secure session storage, app-lifecycle refresh, and any required authentication callback handling; the web preview storage broker is browser-only. Never include elevated credentials.

During development, inject local mocks instead of any production client, block production network destinations, and omit production credentials. A local emulator, preview, or Android testing build is not isolation by itself.

Implement only: sign-in; own/family profile selection; PDF/photo upload; truthful saved confirmation; find/reopen exact original; Visit Pack; family approval/revocation; eligible own-upload export/delete. Use native file, camera, viewer, and print/share adapters with explicit user initiation. Preserve picked-file bytes; camera photos become the original captured upload. No automatic public sharing, research enrollment, new AI transmission, or medical diagnosis.

Evidence: `DocumentUpload.tsx` uses `upload-document`; `DocumentDetail.tsx` and `src/lib/storage.ts` retrieve originals from `medical-documents`. `src/lib/visit-pack.ts` limits a private, non-AI index to 1–8 reports. `owned-originals-export.ts` limits export to eligible own uploads, 25 files/100 MiB. `reportDeletion.ts`, `delete-personal-report`, and the two `20261227140029`/`20261227140035` migrations restrict deletion; it is not universal report or account deletion. Keep all these limits and honest pending/review states.

## Mock/isolated-QA acceptance gate
- Owner, permitted caregiver, view-only caregiver, revoked caregiver, and unrelated user have the correct access; forged patient IDs fail.
- Switching profiles mid-upload/view/export clears stale results; revocation prevents new retrieval and invalidates active UI. Explain that already downloaded copies cannot be recalled.
- PDF/photo originals reopen byte-for-byte; expiry, interrupted upload, duplicates, and processing failures never produce false success.
- Visit Pack remains an index; export validates originals; deletion retries honestly and refuses ineligible/family records.
- Logout clears sessions and temporary records. Android back navigation, denied permissions, large text, light/dark mode, and small screens work without overlap.
- Extraction is labeled separately from uncertain AI interpretation. No production traffic or paid AI calls occur.

Use existing synthetic tests under `tests/` as inputs, plus Android emulator/device tests. Local policy/Edge-contract QA may use synthetic fixtures only after separate environment approval; mocks alone cannot verify deployed enforcement.

## Blockers, credits, approvals, and reversal
- Consent gap: `Settings.tsx` AI/research switches currently change local UI state; the inspected upload analysis branch does not consult those switches. Do not represent them as enforced consent. Clarify the existing boundary before production connection; fixes require separate approval.
- Live deployment/policy parity is unverified, and self-service account deletion is unavailable. Neither should be promised by native parity.
- Exact function-preserving migration and private-workspace eligibility remain gates; no fully draft-only native path is documented.
- Official migration guidance estimates 10–35 credits, not a quote for this repository. Native implementation and QA are additional standard usage; agree separate caps after scope review. The December mobile promotion expired December 31, 2026; do not budget free credits. Avoid paid cloud simulators, assets, and store work.
- Required approvals: isolated workspace/private repository and mock setup; migration confirmation in a separate message; native addition after migration; separately, any production connection, callback/settings changes, backend fixes, merge to public main, web publish, or store distribution. None is authorized here.
- Migration can be reverted through project history. Lovable documents native addition as non-removable; an independent workspace contains that commitment. Code rollback cannot recall exported files or undo external changes. No release or live cutover is included.

Sources: [Upgrade](https://docs.lovable.dev/features/upgrade-to-tanstack-start), [Mobile apps](https://docs.lovable.dev/features/mobile-apps), [Testing](https://docs.lovable.dev/features/mobile-apps-test), [Git sync](https://docs.lovable.dev/integrations/git-sync-overview), [Remix](https://docs.lovable.dev/features/projects/remix).
