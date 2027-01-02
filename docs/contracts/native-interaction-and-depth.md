# Native app contracts (apps/mobile)

Area contracts for the Expo iPhone and Android app. `docs/contracts/README.md`
lists every area contract.

## Native interaction and depth contract

Direction, 2026-09-06:

- Preserve Union Ground's existing theme and exact palette. Use Lovable for design refinement without importing outside colors, providers, identities, or existing-union concepts.
- Home is one full-size moving card above one pinned drawer. Match the sibling animation and 44px facing corners; keep the exposed Home edge available to close. Both side panels must offer useful destinations and actions.
- Guide's composer sits low at rest and immediately above the keyboard when shown. Input screens support downward keyboard dismissal and scrolling to every field.
- Improve existing pages without wholesale redesign, and expand shallow organizing workflows.
- Native integration and acceptance include both physical iPhone and Android phones. Build or browser proof alone is insufficient.

- My work on the phone is one list of everything that needs the person, each row naming its kind, with a board as the second view and record drill-down. It uses Union Ground tokens and organizing records. Work widgets and their customization are retired.
- Messages on the phone opens in sections with counts; Newest first is a switch, and the choice is kept per person. The three message groupings and their first-visit sheet are retired.
