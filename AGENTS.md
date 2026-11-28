# Salus UI

<!-- ASTRYX:START -->
Use Meta's Astryx Neutral theme for Salus-owned screens. The pinned packages are
`@astryxdesign/core`, `@astryxdesign/theme-neutral`, and `@astryxdesign/cli`.

- Use Astryx primitives for new React controls and use the shared renderers in
  `src/salus-html.ts` for controls in server-rendered pages. Use Astryx CSS tokens
  for application layout and native form controls that require browser behavior.
- `src/astryx.css` loads the upstream styles and fonts. The build serves them locally
  for both the receipts app and the guest test setup.
- Use `npm exec -- astryx component <Name>` to check the installed component API
  and `npm exec -- astryx doctor --built .` to check the design-system setup.
<!-- ASTRYX:END -->
