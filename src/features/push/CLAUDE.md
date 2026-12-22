# Push: the phone app's notifications

## What it does
Sends a push to the Android and iOS app (`../50agents-Mobile-app`) when something needs the person: a new Needs you item (credits warnings included) or a run that failed. The website has none. Sends go straight to Firebase Cloud Messaging (FCM) over its HTTP v1 API: no firebase-admin package and no Expo push service in between. A tap opens the push's `path` in the app.

## Screens
None. The phone app asks for permission, registers its token and opens the push's path on a tap (`src/lib/push.ts` in the app repo).

## Server
- Table `push_device` (migration 1): `token` (primary key), `person`, `platform` (`android` or `ios`), `created_at`, `seen_at`; index on `person`. One row per token: a phone that signs in as someone else moves to them. Kept by a workspace clear (`KEPT` in `src/server/account.ts`), like members.
- Routes (`/api/push`): `POST /devices { token, platform }` saves or refreshes this phone for the signed-in person (401 signed out, 400 on a bad token or platform). `DELETE /devices { token }` forgets it (the app calls it before sign-out).
- `notify(to, { title, body?, path })` (exported, server only): `to` is a person's id from `person()`, or null for the workspace's Owners and Admins (and the local run's person). `path` must be a path inside the app (`/needs`, `/tasks/12`); anything else sends nothing. The send runs after the caller's work and never throws. A token FCM says is gone (`UNREGISTERED`) is deleted; other failures are logged.
- `fcm.ts`: reads the service account once (`FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`; or `FIREBASE_SERVICE_ACCOUNT`, the JSON or a path to the file), signs a JWT with `node:crypto`, swaps it for a Google access token kept for an hour, and posts one message per phone (`notification`, `data.path`, Android channel `default`, iOS sound). Without the keys nothing is sent and the app works the same.
- Tested in `server.test.ts` (Google stubbed with `fcmForTest`): registering, moving a token, forgetting, who gets a push, a bad path refused, one sign-in for many sends, a dead token removed, nothing sent without keys.

## Promises

**1. What Push offers others**
- `notify(to, push)` from `server.ts`.

**2. What Push reads or calls**
- `person()`, `ws()` and the `member` table (`authDb`) from `src/server/workspace.ts`; Google's token endpoint and FCM.

**3. What others say about Push**
- Needs you: every item `openNeed` stores sends a push, opening `/needs`. **True.**
- Tasks: a run that fails sends a push to Owners and Admins, opening `/tasks/<id>`. **True.**

## viaSocket calls
None.

## Decisions
- **Direct FCM, not Expo's push service** (24 Nov): no third party in between, and room for topics and silent pushes later. The phone uses `@react-native-firebase/messaging`.
- **No firebase-admin:** the HTTP v1 call and the JWT need only `node:crypto` and `fetch`, so `package.json` is unchanged.
- **Three keys preferred over one JSON** (24 Nov): easier to read and change in a host's dashboard; the JSON still works as a fallback.

## Open
- **UNTESTED on the hosted app:** the keys must be set on Embarko by the maintainers.
- Tested locally 24 Nov on an Android emulator: the token registered, a push sent with these keys arrived in the tray, and dead tokens were removed. Not yet checked: the tap in each state, and iOS (needs `GoogleService-Info.plist` and the Apple push key).
- A setting to turn pushes off per person is not built.
