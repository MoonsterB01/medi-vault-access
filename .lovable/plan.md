# Android-first MediVault: safe implementation plan

## Recommendation
Create a genuine Expo/React Native patient app in an independent private workspace, with mock-only connections during development. Leave the published Vite site and public GitHub main untouched. Do not add mobile to the current project yet.

The inspected working tree is clean at `32dca482173d403e0907bcab69642afbddbfcd4f`. Source was reviewed; deployment, live policies, and native behavior were not verified. No tests, Supabase calls, settings changes, commits, asset generation, or deployments were performed.

## Smallest supported sequence
1. **Isolation approval:** prepare an independent project/remix with no Git connection or a separate private repository. Remove production references before running previews; a remix does not automatically isolate services. Confirm migration eligibility and mobile availability. Do not provision/copy a database.
2. **Migration approval, separate message:** run the full supported Classic-to-TanStack Start upgrade there. No smaller compatibility switch is documented. Preserve routes, auth guards, styling, upload/retrieval behavior, and privacy wording through the required routing, React/Tailwind, SSR, and configuration changes. Preserve behavior—not the Vite implementation.
3. **Native approval, later message:** after migration review, add Expo in that workspace’s non-draft main version, then implement Stage 1 only.
4. **QA approval:** use local mocks and an Android emulator/device; optionally an isolated local backend with synthetic fixtures. No live connection or release is included.

**Important migration gate:** the official migration also classifies and moves eligible Edge Function implementations/call sites. It is not automatically frontend-only. Establish contract-preserving handling before approval; do not proceed if the supported workflow cannot retain the shared external endpoints. No function deployment, database migration, or current service-setting change is permitted.

## Isolation from public main
A migration draft stays out of Git until accepted, but native addition cannot happen in a draft. Lovable’s “main version” means non-draft workspace, not necessarily Git’s `main` branch. Selecting another synced branch can isolate code, but requires a user-controlled Git setting change and does not isolate data. I cannot confirm that this alone supports the entire isolated native workflow. An independent private workspace is safer; it must pass the eligibility gate first.

Git sync is not publishing. Do not merge, switch this project’s synced branch, publish the website, or distribute an app during development. Avoid changes under `supabase/functions`, which can trigger external function deployment through sync.

## Shared contracts, native implementation
Share types, validation, patient-scope rules, and service contracts. Keep the web client; use a native-specific Supabase client with secure token storage, lifecycle-aware session refresh, and callback handling where needed. The existing browser preview-auth broker cannot be reused natively. Sharing accounts means the same backend identity—not copying web sessions. Never put elevated credentials in the app.

Inject mocks, omit production credentials, and block production network destinations. Ordinary previews/Android testing builds can otherwise reach real data.

Native scope: sign-in → own/family selection → PDF/photo upload → truthful saved confirmation → find/reopen exact original; plus Visit Pack, family consent/revocation, and eligible own-upload export/delete. Use native camera/file/view/print/share adapters, only on user action. Preserve uploaded bytes, existing permissions, and uncertainty labels. No public sharing, research enrollment, new AI transmission, or medical advice.

## Existing boundaries to preserve
- `DocumentUpload.tsx` calls `upload-document`; `DocumentDetail.tsx` and `src/lib/storage.ts` retrieve originals from `medical-documents`.
- `src/lib/visit-pack.ts`: private, non-AI index of 1–8 reports, not a bundle of originals.
- `owned-originals-export.ts`: eligible own uploads only, up to 25 files/100 MiB—not a full account export.
- `reportDeletion.ts`, `delete-personal-report`, and migrations `20261227140029`/`20261227140035`: restricted personal-report deletion with pending/review outcomes. Account deletion is unavailable.
- Revocation must block new access and clear active screens. Previously issued URLs may remain valid until expiry; downloaded/printed copies cannot be recalled.

## Synthetic acceptance checklist
- Owner, permitted caregiver, view-only, revoked, and unrelated users get correct access; forged patient IDs fail.
- Profile switching cancels stale upload/view/export results; logout clears sessions and temporary files.
- PDF/photo originals reopen byte-for-byte; expiry, interruption, duplicates, and analysis failure never create false confirmation.
- Visit Pack/export retain limits; deletion rejects ineligible/family records and handles retries honestly.
- Android back navigation, denied permissions, large text, small screens, and light/dark mode work without overlap.
- Extraction and uncertain AI interpretation remain distinct; tests make zero production or paid-AI requests.

Reuse synthetic tests in `tests/`; add native device coverage. Mocks cannot prove deployed RLS or function behavior.

## Blockers, cost, approvals, reversibility
**Blockers:** isolated-workspace eligibility; preserving external function contracts through the official migration; unverified deployed parity; and consent controls. `Settings.tsx` AI/research switches currently update local state, while the inspected upload analysis branch does not consult them. Do not claim enforced opt-out; production consent parity needs clarification and separately approved work.

**Credits:** official migration estimate is 10–35 credits, not a repository-specific quote. Native implementation and QA cost extra; approve separate caps after scope review. The December mobile offer expired December 31, 2026. Avoid paid cloud simulators/assets/store work.

**Explicit approvals:** isolation/mock setup; migration confirmation in a separate message; native addition in a later message; isolated QA setup. Production connections, callback/settings changes, backend fixes, public-main merge, web publishing, and store release each need separate authorization.

**Reversal:** migration can be reverted through project history. Lovable documents native addition as non-removable; an independent workspace contains that commitment. Code rollback cannot recall exported copies or undo external changes.

Sources: [Upgrade](https://docs.lovable.dev/features/upgrade-to-tanstack-start), [Mobile apps](https://docs.lovable.dev/features/mobile-apps), [Testing](https://docs.lovable.dev/features/mobile-apps-test), [Git sync](https://docs.lovable.dev/integrations/git-sync-overview), [Remix](https://docs.lovable.dev/features/projects/remix).
