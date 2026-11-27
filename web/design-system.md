# Dashboard typography and responsive layout

Keep operational data readable before adding density. Use the shared typography roles in `styles.css`; do not choose a one-off font size to fit a component.

| Role | Default size | Treatment |
| --- | --- | --- |
| Page title | 24–28 px | Bold; the only fluid size |
| Panel title and request identity in the drawer | 20 px | Semibold; the identifier and microservice share the same size |
| Section title and conversation text | 16 px | Semibold for headings; normal weight and 1.6 line height for messages |
| Grid identity and regular body text | 15 px | Semibold for identifiers and names; normal for prose |
| Status, control and responsible person | 14 px | Semibold for important values; keep labels visible alongside semantic colors |
| Metadata and timestamps | 13 px | Use readable muted text, not reduced opacity |
| Auxiliary markers | 12 px | Reserve for redundant UI details such as file-type icons |

Sizes are expressed in `rem`; the root follows the browser preference. Use unitless line heights and the shared weight tokens. Reserve `--type-meta` for context, not for the only visible deadline or request identifier. Keep semantic text at WCAG AA contrast on the actual background: 4.5:1 for normal text, 3:1 only where large text qualifies. Verify hover, selection and warning backgrounds when adding a state.

## Reflow and interaction

- Keep one grid and one set of results, filters, actions and selection. At 960 CSS px and below, the same request row groups conversation, portal, deadline and latest activity with visible field labels. Below 580 CSS px, the action buttons stack and the request drawer fills the available viewport.
- Preserve content instead of shrinking type. Let long identities, links, filenames and status labels wrap, and keep unavoidable two-dimensional scrolling inside the grid. The drawer scrolls vertically and stacks its summary fields on phones.
- Use native buttons, links and disclosure controls. Keep keyboard focus visible and maintain a comfortable target (about 44 CSS px) for primary touch actions. Avoid hover-only access to actions or information.
- Test with long realistic values, a wide and a narrow viewport, keyboard and touch. Use `pnpm test` for the Chromium fixture. Treat CSS viewport emulation and real browser zoom or physical devices as distinct checks.
