# Release Process

Checklist to cut a new Keres release. Steps 1-2 are manual; everything after
the tag push is handled by [`.github/workflows/release.yml`](../../.github/workflows/release.yml).

## 1. Pre-flight

- [ ] `bun run release:check` passes. It first audits the client, admin, showcase and site
      translations so as to fail early; then it runs `typecheck` and `lint`, applies the
      formatting, checks that every version controlled by `scripts/lib/version.ts` matches
      the root `package.json`'s version, requires a clean worktree and finishes on
      `test:report` (with integration and coverage).
- [ ] The release's `verify` job runs the same command with `--ci`: there the formatting is only
      checked, the worktree does not have to be clean (the workflow itself writes the version coming
      from the tag) and the suites are the unit ones with coverage - the integration ones have their own job in
      `ci.yml`. No artifact starts being compiled before that passes.

- [ ] Decide the compatibility numbers in
      [`packages/shared/metadata/ReleaseVersions.ts`](../../packages/shared/metadata/ReleaseVersions.ts):
      the story export format and the sync protocol version are bumped by hand, in an official release
      only, when the shape of an export or of the wire changed (with the matching migration).
      `release:check` prints them so the question gets asked.

## 2. Version and release name

- [ ] Decide the new semver version and a codename in the spirit of
      [`docs/extras/fluff_release_names.md`](../extras/fluff_release_names.md).
- [ ] Run `bun run version:set 1.2.3 Galatea` (replace both values). It updates the
      version-controlled manifests listed in `scripts/lib/version.ts`, Expo's `app.json`, and the `name`/`version` fields of
      [`packages/shared/metadata/AppRelease.ts`](../../packages/shared/metadata/AppRelease.ts),
      the one human-facing identity consumed by both client and server. The rest of that
      file is hand-owned and survives the stamp.
- [ ] Set the release's `phrase` in `AppRelease.ts` by hand, quoting the new entry's line.
- [ ] Add the release's entry to
      [`docs/extras/fluff_release_names.md`](../extras/fluff_release_names.md).

> The release workflow repeats the version stamp from the tag as a safeguard, so the stamped
> manifests and the packaged application version stay aligned before the tag is created. `apps/e2e`,
> `apps/verification` and the charon packages keep their own versions and are not stamped.

## 3. Tag and push

```bash
git tag v1.2.3
git push origin v1.2.3
```

The **`v` prefix is required** — the workflow only triggers on tags
matching `v*.*.*` (see `on.push.tags` in `release.yml`); a tag without it
pushes silently and releases nothing.

## 4. What happens next (automated)

Pushing the tag runs `.github/workflows/release.yml`, which:

1. Re-verifies the monorepo (typecheck, lint, test:coverage).
2. Builds and publishes the API's Docker image to GHCR, tagged with the
   version and `latest`.
3. Builds desktop installers for Windows (nsis + portable), macOS (dmg),
   and Linux (AppImage + Flatpak) — for both shells, the Electron
   `apps/desktop` and the Tauri `apps/desktop-nymph` — all currently
   **unsigned** (no code-signing certificate configured yet). The release is
   only created once the Nymph jobs finish too (`create-release` needs them),
   so a failed or still-running Nymph build never ships a release without it.
4. Builds a signed Android APK + AAB for both the React Native client
   (`mobile-android`) and the Tauri Nymph shell (`desktop-nymph-android`),
   using the same Android keystore secrets. iOS is out of scope (no paid
   Apple Developer account or bundle identifier configured).
5. Packages **Keres Server** zips for Windows x64, Linux x64, and
   macOS arm64 (`Keres-Server-<os>-<arch>-<version>.zip`) — the home API
   without Docker. Docker/GHCR remains the production PostgreSQL channel.
   DO. NOT. FORGET. To check if Docker builds. (1.4 failed release first time)
6. Collects every artifact into a single GitHub Release on the tag, with
   auto-generated release notes.

Local packaging of **Keres Server** is `bun run api:build` (same
script the release job runs). It writes `apps/api/dist-server/keres-server/`
and a versioned zip next to it.

Nothing here needs manual intervention unless a job fails.

## 5. Development builds

A tag like `v1.2.3-dev1` runs `.github/workflows/dev-build.yml` instead: it compiles the same artifacts
without creating a GitHub Release, without publishing a Docker image and without touching `latest`. Re-pushing the same
dev tag cancels its earlier build; different dev tags run side by side. Releases themselves always use a plain `vMAJOR.MINOR.PATCH` tag.
