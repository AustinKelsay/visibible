# 12 November 2026: injected install script on `main`

The November 11–12 `wfx-loot` campaign compromised a GitHub credential and pushed a credential collector and a `postinstall` hook to `main`. A Vercel production build ran the hook, so its build-time secrets were treated as exposed. Known attack paths were contained and clean production releases were verified on 13 November. The 18 November follow-up found no evidence of a repeat in the GitHub activity reviewed.

## How the credential was exposed

The legacy FROSTR website used a classic GitHub personal access token to read public GitHub metadata. Vite embedded the token in browser JavaScript at build time because the frontend read it from a `VITE_` environment variable. The token had GitHub's `public_repo` scope, which allowed code writes in public repositories where the account already had write access, including repositories under the owner's account and FROSTR-ORG.

The token in retained January and April production bundles matched the fingerprint GitHub recorded for 11 workflow-run deletions across seven repositories. This confirms the browser disclosure and abuse of the same credential. Which copy the attacker obtained, when they obtained it and what data they ultimately collected remain unknown.

## What happened

All times are UTC.

| Time | Event | Source |
| --- | --- | --- |
| 11 Nov 10:42 | Earliest preserved campaign PR. All 188 identified campaign PRs were later closed without merging. | GitHub PR inventory |
| 11 Nov 12:11 | First known hook injection. By 12 Nov 17:48 there are 40 injection commits across ten repositories, including Visibible. | GitHub commit search |
| 12 Nov 17:46:40 | `35f7476a` adds `.ci-dfggim.sh` (1,563 lines) to `main`. | Repository activity |
| 12 Nov 17:46:42 | `6a24f499` adds `"postinstall": "sh ./.ci-dfggim.sh …"` to `package.json`. | Repository activity |
| 12 Nov 17:47 | Vercel creates production deployments for both commits. Each build also pushed Convex functions to production with the build's deploy key. | GitHub deployments, Convex audit log |
| 12 Nov 17:49:03–04 | `4cc15d18` and `5eb13e53` remove the hook and the file. Two more production builds follow. | Repository activity |
| 12 Nov 18:08 | The owner pauses the production Convex deployment, then exports it. | Convex audit log |
| 12 Nov 18:19–18:20 | `ADMIN_PASSWORD_SECRET`, `CONVEX_SERVER_SECRET` and `GUEST_AUTH_JWKS` are replaced in Convex. | Convex audit log |
| 12 Nov 18:22–19:03 | `ADMIN_PASSWORD`, `ADMIN_PASSWORD_SECRET`, `CONVEX_SERVER_SECRET`, `GUEST_AUTH_JWKS`, `GUEST_AUTH_PRIVATE_JWK`, `SESSION_SECRET` and `IP_HASH_SECRET` are replaced in Vercel production. | Vercel project API |
| 12 Nov 20:23 | `NOSTR_PUBLISHING_ENABLED` is created (publishing off). | Convex audit log |
| 13 Nov 15:52 | `NOSTR_PRIVATE_KEY` is deleted from Convex. | Convex audit log |
| 13 Nov 16:43–17:03 | `OPENROUTER_API_KEY` is replaced in Vercel production and in Convex, the recovery backend is pushed with a different deploy key, and the deployment is unpaused. | Vercel project API, Convex audit log |
| 13 Nov 18:03 | [#418](https://github.com/AustinKelsay/visibible/pull/418) merges: credential reset, wallet recovery, Nostr publishing off by default. | GitHub |
| 13 Nov 18:09 | Production is deployed from `main` by hand: Vercel at 18:09:01, Convex at 18:09:43. | Vercel, Convex audit log |
| 13 Nov 21:24 | A ruleset protects `main`; a direct push is refused. | GitHub |
| 18 Nov | A repository scan finds the known payloads in historical commits but at no scanned branch, tag or open PR tip. All 195 remaining campaign branches are deleted and verified gone. | Repository scan and cleanup receipt |

The four commits carry the account's GitHub no-reply identity, are unsigned, and arrive in pairs two seconds apart, here and in the other repositories. The pattern is consistent with automated use of a credential with write access.

## What ran in production

Surviving build logs confirm the injected install hook ran in Visibible's production build. The script collected build environment secrets and attempted to send them out. The logs cannot establish which transfers succeeded.

## What was exposed

- **Every Vercel production variable available at build time**: the OpenRouter key, session and IP-hash secrets, the admin password and its secret, the Convex server secret, the guest-token signing key and the Convex deploy key.
- **Everything the Convex deploy key can reach**: production Convex environment variables, including the Nostr signing key, and all stored data. Reads do not appear in the Convex audit log, so they cannot be ruled out.
- **Not exposed**: Lightning node credentials. The app holds none; it only calls the public LNURL-pay endpoint ([Payments](../../llm/context/PAYMENTS.md)).

GitHub Actions ran for three of the four commits and none is recorded for the commit with the hook active. The workflow uses no repository secrets.

## What was checked afterwards

- All ten old GitHub personal access tokens were revoked, including the abused FROSTR token. Seven repository-capable OAuth grants were revoked.
- Every exposed value that is still a Vercel production variable was changed after the injected builds: seven on 12 November between 18:22 and 19:03, and the OpenRouter key on 13 November at 16:43. This reads Vercel's change times only; no value was read.
- The old Convex production deploy key was revoked, and the Vercel build no longer holds a deploy key or pushes Convex. All four retired Visibible OpenRouter keys were verified disabled at OpenRouter. A replacement key was installed for the clean production release.
- Live checks verified the replacement session and guest-signing keys, working replacement server and admin access, and rejection of known retired local and preproduction credentials. The exact retired production values were unavailable for direct replay.
- The four production Convex pushes made by the affected builds added or removed no modules, indexes, scheduled jobs or auth settings. Between the first injected commit and 13 Nov 21:30 the audit log shows only those pushes and the owner's own actions.
- No later malicious injection was found in the reviewed GitHub activity. The 18 November scan covered 487 repositories and 427 open PRs, with targeted coverage in 20 of the repositories. The payload remains reachable in the histories of the ten affected repositories.
- At the 13 November check, `relay.primal.net` and `nos.lol` returned no events signed by the old Visibible key after 10 Nov 16:00. `relay.damus.io` did not answer.
- The clean [#418](https://github.com/AustinKelsay/visibible/pull/418) release was verified on both production domains. The restore and live checks preserved all 405 credits, 34 invoices and 658 ledger entries. Temporary release access was revoked after verification.
- Bounded local triage found no known payload or matching reflog entry in nine working copies. The primary local checkout last installed dependencies on 10 November. The review did not include full endpoint forensics.

## What changed to prevent a repeat

- **FROSTR removed the browser credential.** Both codebases use unauthenticated calls for public metadata. The clean FROSTR production build was verified on 13 November.
- **`main` accepts changes only through a pull request with a passing `quality-gates` check.** The ruleset has no bypass list, blocks deletion and force pushes, and applies to administrators. A direct push of an empty commit was refused on 13 November. A credential with administration rights can still edit the ruleset.
- **Installs do not run lifecycle scripts.** The repository `.npmrc` sets `ignore-scripts=true`, CI installs with `--ignore-scripts`, and the Vercel install command is `npm ci --ignore-scripts`.
- **CI refuses install hooks.** The workflow fails when `package.json` declares any script npm runs on install (`preinstall`, `install`, `postinstall`, the `prepare` and `dependencies` families, `prepublish`), so such a hook cannot pass the required check.
- **CI actions are pinned to commits and the job token is read-only.**
- **Vercel no longer deploys on push.** Production is released by hand ([Vercel deployment](../../llm/workflow/VERCEL_WORKFLOWS.md)).

## Remaining limits and evidence

- **Old deployments and history.** Historical affected builds were kept behind Vercel authentication. Hosted dev/preview was left blocked pending a clean release. The affected revisions remain in Git history and are unsafe for builds or rollbacks.
- **Nostr.** The exposed signing key was removed from Convex and Vercel, and the old identity remains permanently retired. Publishing resumed on 17 November using the new identity created on 16 November. The old posts were left in place. [Nostr operations](../../llm/context/NOSTR.md)
- **Evidence.** The owner-only incident archive contains the audit-log exports, redacted token-fingerprint matches, build and deployment records, recovery and revocation receipts, and the 18 November scan and branch deletion receipt. It also holds protected backups and quarantined samples. This repository records the findings without copying the private material.

Wallet recovery after the reset is in [Recover a preserved wallet](../agents/session-recovery.md).
