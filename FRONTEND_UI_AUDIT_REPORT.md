# Frontend UI Audit Report

## Scope and current status

This audit covers the student-facing React application on branch `v4-koha-backed-reader`. The backend authentication, Koha integration, lending rules, reader APIs, and protected PDF delivery are treated as verified contracts and are not candidates for change in this task.

The current frontend already supports patron sign-in, catalogue search, eBook resolution, issue creation, loan listing, returns, protected reader-session creation, PDF.js rendering, and progress writes. Its main deficiency is synchronization: several backend capabilities are either not represented in the interface, not retained through navigation/refresh, or presented with generic states that do not tell a student what to do next.

## Frontend-backend feature matrix

| Feature | Backend endpoint | Frontend component | Current status | Missing UI or behavior |
| --- | --- | --- | --- | --- |
| Patron sign-in | `POST /api/auth/patron/login` | `App.tsx` login form | Implemented | Successful ordinary sign-in does not lead to a dedicated dashboard. |
| Session restore | `GET /api/auth/me` | `App.tsx` | Implemented | Route restoration recognizes only catalogue and My eBooks. |
| Portal capability mode | `GET /api/capabilities` | `App.tsx` | Implemented | No student-facing issue. |
| Catalogue search | `GET /api/catalog/search` | `App.tsx` catalogue | Partially complete | Availability is not prominent, cover fallback is weak, and selecting a result does not create a refresh-safe detail route. |
| eBook detail resolution | `GET /api/ebooks/access?biblioId=...` | `App.tsx` detail view | Partially complete | Search metadata such as publisher is discarded when converting a result to an eBook. Detail state is lost on refresh unless entered through a Koha link. |
| Active-loan check | `GET /api/issues/check-active` | `App.tsx` detail view | Implemented | The transition from issue success to My eBooks is not explicit enough. |
| Issue eBook | `POST /api/issues` | `App.tsx` detail view | Implemented | Needs a clear next action to My eBooks after success. |
| Student loan list | `GET /api/loans/my` | `MyEbooks.tsx` | Mostly complete | No dashboard summary and no reading-progress status. Some labels contain character-encoding defects. |
| Reading progress | `GET /api/issues/:issueId/progress` | Used only when opening reader | Partially represented | Progress returned by the backend is ignored in Dashboard/My eBooks, so “not started” versus “continue from page” is not visible. |
| Return loan | `POST /api/loans/:loanId/return` | `MyEbooks.tsx` | Implemented | Existing loading and confirmation behavior should be retained. |
| Reader session | `POST /api/secure/request-token` | `App.tsx`, `PdfReader.tsx` | Implemented | Opening state is generic and return destination labeling is not always accurate. |
| Protected PDF | `GET /api/reader/:issueId/document` | `PdfReader.tsx` | Implemented | Session-expired, loan-expired, network, and PDF failures need distinct actionable messages; controls need stronger mobile treatment. |
| Reader progress save | `POST /api/reading-history` | `App.tsx` | Implemented | No student-visible confirmation is required, but the accumulated status should appear in loan views. |
| Admin loan management | `/api/admin/loans...` | `AdminEbookDashboard.tsx` | Existing, outside this task | No changes proposed. |

## Missing features and ignored data

1. There is no student Dashboard route or component, despite available patron and loan data.
2. `publisher`, catalogue availability, and the active-issue state are not consistently carried into the book-detail presentation.
3. Loan progress is fetched when a reader opens but is not shown in My eBooks and is not used to summarize reading status.
4. Catalogue result selection is held only in React memory; a refresh loses the selection.
5. Navigation lacks Dashboard and does not consistently express the intended Login → Dashboard → Catalogue → Details → Issue → My eBooks → Reader journey.
6. The student detail page exposes a technical “MARC 856” explanation that is not useful to students and uses obsolete institution wording.
7. Reader failures collapse authentication/session expiry and loan-access expiry into a generic message.
8. Several loading labels contain broken character encoding, and some responsive layouts rely on desktop-first fixed grids or horizontal rows.

The catalogue contract does not currently return a cover URL, and the resolved `Ebook` contract does not include publisher. The frontend must not invent a backend field or a direct external URL. It can show a branded cover placeholder and retain publisher from an in-memory search result when available.

## Required changes

- Add a student Dashboard backed only by the existing session and loan-list APIs.
- Add explicit Dashboard, Catalogue, and My eBooks navigation with history-aware routes.
- Make book details refresh-safe through `/ebooks/access?biblioId=<number>` while keeping all service URLs and credentials server-side.
- Preserve permitted search metadata for the selected result and display title, author, publisher, year, ISBN, availability, and a cover placeholder.
- Enrich active loan presentation with best-effort progress reads; progress failure must not prevent loans from loading.
- Add a clear My eBooks next action after a successful issue.
- Replace technical student-facing implementation details with academic-library guidance.
- Provide specific loading, empty, session-expired, loan-expired, network, and document-error states.
- Improve responsive card, navigation, detail, and reader layouts.
- Correct visible text encoding defects in touched student-facing files.

## Proposed UI improvements

The portal will use the existing COMSATS mark with a restrained navy, white, and gold system. A new dashboard will welcome the authenticated student, summarize active and historical loans, show the nearest return date, and provide direct Browse, My eBooks, and Continue Reading actions. Catalogue results and book details will use consistent academic-library cards, visible availability badges, and an intentional cover placeholder when no cover is supplied.

The reader will retain the protected, portal-relative PDF flow while improving its loading indicator, compact controls, and recovery messages. In particular, an expired reader token will display: “Your reading session has expired. Please reopen the book.”

## Security boundary

All inspected student requests use relative `/api/...` portal endpoints with session cookies. No frontend change should introduce an OAuth client identifier, OAuth secret, Koha base URL, Koha bearer token, PDF storage path, upload identifier, or direct protected-PDF URL. The opaque loan/eBook identifiers already required by portal APIs remain acceptable application identifiers.
