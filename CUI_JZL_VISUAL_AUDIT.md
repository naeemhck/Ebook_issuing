# CUI / Junaid Zaidi Library visual audit

Audit date: 2026-07-14

## Official pages inspected

- https://library.comsats.edu.pk/
- https://islamabad.comsats.edu.pk/
- https://islamabad.comsats.edu.pk/junaid-zaidi-library.aspx

Only these official COMSATS pages and their directly linked stylesheets/assets were used. No social-media, third-party logo, or inferred brand-guide source was used.

## Official assets discovered

- Islamabad Campus header/footer logo: `https://islamabad.comsats.edu.pk/assets/img/COMSATS-logo.png` (used unchanged as `src/assets/comsats-logo.png`).
- JZL site logo: `https://library.comsats.edu.pk/img/COMSATS_new_logo.png` (observed, not bundled).
- The campus library page uses photographic JZL imagery; it is not needed for this task-oriented portal shell.

The accessible logo text in the portal is “COMSATS University Islamabad”. The logo is never recolored, cropped, stretched, or used as a watermark.

## Exact observed values

The Islamabad Campus stylesheet declares/uses `#062d4f`, `#093B6A`, `#0b1e34`, `#0f2a43`, `#00317a`, `#4fc6dd`, `#44bce2`, `#CAE9FD`, `#f3f8fc`, `#eef6ff`, `#0f172a`, `#475569`, `#64748b`, `#ffc451`, `#ffc107`, `#198754`, `#b02a37`, and white. Its Bootstrap theme includes `#2c3e50`, `#3498db`, `#18bc9c`, and `#ecf0f1`.

The JZL stylesheet declares `--primary: #4fc6dd`, `--dark: #161616`, `--light: #F5F5F5`, and `--secondary: #9B9B9B`; its Bootstrap theme uses `#00317a`, `#8098bd`, `#b3c1d7`, white, and `rgba(0, 49, 122, 0.25)` for focus treatment.

Observed font imports/families:

- Islamabad Campus: `Source Sans 3`, `Oswald`; stylesheet references also include `Inter` and `Raleway`, with sans-serif fallbacks.
- JZL: `Open Sans`, `Roboto`, and `Oswald`, with sans-serif fallbacks.

The portal uses the existing local font stack with `Source Sans 3` first when available; it does not introduce remote font tracking.

## Repeated interface patterns

- Institution-first logo lockup, followed by a horizontal primary navigation.
- Dark blue institutional surfaces with white text and cyan/light-blue accents.
- White content cards over very pale blue or white sections.
- Strong section headings, short eyebrow labels, restrained shadows, and thin dividers.
- Resource-oriented cards and link groups rather than retail product tiles.
- Multi-column institutional footers that collapse on narrow screens.
- A separate mobile menu/navigation presentation rather than compressed desktop links.

## University-site characteristics

The campus site is spacious and contemporary, with a strong institutional header, clear heading hierarchy, academic/research positioning, large media areas, structured service cards, and a dark footer. Its dominant content language is education, research, campus life, and student service.

## Library-site characteristics

The JZL site foregrounds “Junaid Zaidi Library” and “Knowledge in Your Hands”, with direct access to OPAC, HEC Digital Library, e-book resources, thesis catalogues, research support, user guides, and library spaces. Cyan is more prominent than on the campus site, while dark blue remains the institutional anchor.

## Suitable portal elements

- Official CUI logo plus a text lockup naming Junaid Zaidi Library and Student eBook Portal.
- Dark-blue primary actions, cyan divider/accent, pale-blue page background, white task cards.
- Academic-resource language, compact horizontal navigation, clear sign-in status, and restrained footer.
- Strong visible focus indicators, text status labels, and a neutral dark reader canvas.

## Elements not copied

- Complete HTML/CSS, carousels, news feeds, admissions promotion, campus hero photography, social widgets, analytics/tracking, contact details, and large multi-column sitemap navigation.
- The library site's placeholder `info@company.com` value is explicitly excluded.
- Decorative campus imagery is excluded from the PDF reading surface.

## Accessibility observations

Some official combinations are suitable only for decorative/large text (notably cyan on white and amber on white). The portal therefore uses dark blue for links/actions, reserves cyan for borders and emphasis, uses `#8a4b00` rather than bright amber for warning text, and supplies text labels alongside status colors. Focus uses a 3px `#0d6efd` outline. Motion is suppressed under `prefers-reduced-motion`. The responsive shell wraps instead of allowing horizontal page overflow.

## Proposed portal tokens

| Token | Value | Purpose |
|---|---:|---|
| `--cui-primary` | `#00317a` | Primary actions and institutional links |
| `--cui-primary-strong` | `#062d4f` | High-contrast header/footer and headings |
| `--cui-secondary` | `#4fc6dd` | JZL cyan accent and dividers |
| `--cui-accent` | `#ffc451` | Limited non-text emphasis |
| `--cui-surface` | `#ffffff` | Cards and controls |
| `--cui-surface-muted` | `#f3f8fc` | Page background |
| `--cui-border` | `#b3c1d7` | Dividers and input borders |
| `--cui-text` | `#0f172a` | Main text |
| `--cui-text-muted` | `#475569` | Secondary text |
| `--cui-success` | `#146c43` | Success text/status |
| `--cui-warning` | `#8a4b00` | Accessible warning text |
| `--cui-danger` | `#b02a37` | Error text/status |
| `--cui-focus` | `#0d6efd` | Keyboard focus ring |
| `--cui-shadow` | `0 12px 32px rgba(6, 45, 79, .12)` | Restrained card elevation |

