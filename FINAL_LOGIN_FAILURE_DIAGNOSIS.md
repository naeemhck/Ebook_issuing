# Final Student Login Failure Diagnosis

## Outcome

The remaining login failure was not caused by the React form, frontend routing, Dashboard state, cookies, or session restoration. The portal received the login request, found the Koha patron, and then timed out while calling Koha's OAuth-protected patron password-validation endpoint.

## Exact failing request

- Browser request: `POST /api/auth/patron/login`
- HTTP status: `503 Service Unavailable`
- Portal error classification: `KOHA_UNAVAILABLE`
- Request duration: approximately `36.25 seconds`
- Rate-limit state: 9 of 10 attempts remained, so the failure was not HTTP 429 rate limiting.
- No session cookie was issued.
- `GET /api/auth/me` was not called after this attempt because the login POST did not succeed.

The browser correctly submitted a same-origin JSON request through `handlePatronLogin` and `portalApi.patronLogin`. The request included the expected fields and used `credentials: "include"`.

## Server trace

Observed server sequence:

```text
AUTH_PATRON_LOOKUP_STARTED
AUTH_PATRON_LOOKUP_SUCCEEDED
```

The following expected events did not occur:

```text
AUTH_BASIC_VERIFY_RESULT
AUTH_BASIC_VERIFY_SUCCEEDED
SESSION_REGENERATE_SUCCEEDED
SESSION_SAVE_SUCCEEDED
```

This places the failure inside `KohaClient.verifyPatronCredentials()`, after patron lookup and before session creation. The password-validation fetch did not receive a usable HTTP response before its abort timeout, so the adapter raised `KOHA_UNAVAILABLE` and the portal returned HTTP 503.

## Timing evidence

The portal's configured patron password-validation timeout default was 10 seconds. A separate safe timing probe of the same Koha OAuth token service returned:

- HTTP 200
- Approximately 12.6 seconds elapsed
- Token lifetime: 3600 seconds
- Access token present, but its value was neither printed nor stored

The captured login request took about 36.25 seconds overall. This is consistent with the comparatively slow OAuth/patron lookup sequence followed by the password-validation request reaching its 10-second timeout. Patron lookup itself succeeded, proving that the submitted form, portal endpoint, service-account lookup permission, and basic network route were operational.

## Frontend error handling

The frontend converted the 503 into the generic sign-in message through `loginMessage()`. It did not create `currentPatron`, redirect to the Dashboard, or begin Dashboard API loading. Therefore, none of the post-login automatic state-reset branches caused this occurrence.

## Minimal fix

The portal-side patron-validation timeout default was increased from 10 seconds to 30 seconds:

- `server/config.ts`: default `KOHA_PATRON_AUTH_TIMEOUT_MS` changed from `10000` to `30000`.
- `.env.example`: documented value changed from `10000` to `30000`.
- `server/config.test.ts`: added coverage for the new default and an explicit override.

This does not change the authentication architecture, Koha configuration, OAuth credentials, plugin, database, PDF storage, storage mode, session policy, or authorization rules.

## Validation

- `npm test -- --run`: passed.
  - 13 test files passed.
  - 120 tests passed.
  - 4 database-dependent tests remained intentionally skipped.
- `npm run build`: passed.
- `npm run lint`: passed (`tsc --noEmit`).
- Focused configuration tests: 5 passed.
- Local portal restarted successfully.
- Health endpoint returned HTTP 200.
- Confirmed runtime storage mode after restart: `koha`.

## Remaining live check

A student must perform one new login attempt because the password must not be reused by automated diagnostics. Expected server sequence:

```text
AUTH_PATRON_LOOKUP_STARTED
AUTH_PATRON_LOOKUP_SUCCEEDED
AUTH_BASIC_VERIFY_RESULT
AUTH_BASIC_VERIFY_SUCCEEDED
SESSION_REGENERATE_SUCCEEDED
SESSION_SAVE_SUCCEEDED
```

Expected browser sequence:

```text
LOGIN_RESPONSE_RECEIVED { status: 200, ok: true }
SESSION_RESTORE_SUCCESS { authenticated: true, role: "PATRON" }
LOGIN_SUCCESS
```

If the Koha password-validation call still takes longer than 30 seconds, it will continue to fail safely rather than bypass authentication. In that event, the next evidence required is the safe `AUTH_BASIC_VERIFY_RESULT` or timeout status—not credentials.

## Credential exposure warning

The supplied browser network archive contained the submitted password in its request body. HAR/network exports commonly include request payloads. Delete that exported archive from normal sharing locations and change the affected library password before further testing. Future evidence should include only request URL, status, duration, and safe error code.
