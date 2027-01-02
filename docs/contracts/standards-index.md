# Design and interface standards

How the website and the phone apps of this edition look and behave. This page
is the one list. A change to a screen follows it, or corrects the line here in
the same pull request and says so in the description.

Each rule is one row: what it is, where it applies, and how it is checked.

- **Where.** Public: pages anybody can open without signing in. Signed-in: the
  organizing workspace on the website. Phone web: either of those in a phone's
  browser. Apps: the iPhone and Android apps. All: every one of them.
- **Checked by.** A file name is an automated check. "Review" means a person
  checks it on the running screen in the pull request.
- **Not met yet** marks a rule that a shipped screen still breaks, and where.
  The rule still binds every new or changed screen.

The section numbers are used in code comments ("standards 2.8"), so they do not
change. A missing number is a section this edition does not have.

Other contracts hold the detail for their own subject:
[what a control tells a person](visible-control-honesty.md),
[time zones](time-zones-per-group.md),
[the web shell and the phone apps](web-shell-and-native-mobile.md),
[native interaction and depth](native-interaction-and-depth.md) and
[holding a feature until its release](staged-feature-releases.md).

## Part 1. Principles

### 1.1 Clear decisions

These apply when the organization decides something about a person by a rule,
such as a vote count, the order of requests or a limited number of places.

| Rule | Where | Checked by |
| --- | --- | --- |
| The person sees the outcome, the rule that was used and where they stood under it, without asking anybody. | All | Review |
| The person can check that the rule was followed. An admin chooses how much of other people's identity the list shows, but never so little that the order cannot be checked. | All | Review |
| A departure from the rule needs a written reason, and the people it affects can read it. | All | Review |
| A posted decision is final, or its changes show: who, when and why. | All | Review |
| People are told when a decision about them is posted. | All | Review |
| A card majority, a readiness signal or a poll is never shown as recognition, certification or an election result. | All | Review |

### 1.2 How things work

| Rule | Where | Checked by |
| --- | --- | --- |
| Show only what works for this person now. Do not offer a choice and then refuse it, and do not show a count with nothing behind it. | All | Review |
| Never leave a person guessing. Say a rule, a limit or a wait before it is met, and say why something was refused. | All | `tests/blocked-control-scan.test.js`, review |
| Help fits its screen. A website page can explain its tools; in the apps help is short or one tap away. | All | `tests/page-explainers.test.jsx`, review |
| Check each page in every role that can open it: same place for the title, same layout for sibling tabs, windows that behave alike. | All | Review |
| Nothing is on a screen for show. A feature that half works is a defect. | All | Review |
| Where a reasonable choice could go either way, give a switch with a sensible default. Switches live in Settings or in a sheet opened from the page, not on the working page. | All | Review |
| The organization's own leadership decides who sees what. The platform does not decide it for them. | All | Review |
| A role sees only what it can use. The server refuses what a screen does not offer. | All | `tests/page-explainers-access.test.jsx`, database tests |
| The product knows the person's campaign and place. It does not ask for them again. | All | Review |
| The website and both apps carry the same functions and data, unless the contract for that function says otherwise. | Signed-in, Apps | Review |
| A figure or a claim says where it comes from. | All | Review |
| The demo needs no account, offers every role, uses fictional data only and never reaches a live service. | Public, Apps | Review |

### 1.3 Where the rules are silent

Lean this way:

- Pages with numbers show them as figures, charts or gauges, not as a paragraph.
- Sign-in, forms and anything a person types into stay quiet and plain.
- Light, generous pages with clear order. Strong color is for meaning or for
  one main action.
- Motion answers an action or an arrival. It does not decorate.
- Phone screens run from edge to edge.

## Part 2. Rules for every screen

### 2.1 Honest controls, saved drafts and plain errors

| Rule | Where | Checked by |
| --- | --- | --- |
| Every visible control works, or shows plainly that it cannot. Nothing looks tappable and does nothing. | All | `tests/mobile-message-controls-contract.test.js`, review |
| A blocked control says in words, next to it, what would unblock it. | All | `tests/blocked-control-scan.test.js`. Not met yet: saved Pulse charts in the apps |
| A busy control looks different from a blocked one and keeps keyboard focus. | Signed-in | `tests/busy-control-inventory.test.js`. Not met yet: the controls listed in `config/busy-control-exemptions.json` |
| A limit on length, format, number or file size shows before it is reached. Input is never cut silently. | All | Review |
| A failure says what happened and what to do next, keeps what was typed and offers a retry. No connection is called no connection. | All | Review |
| A save whose answer never came is "could not be confirmed", not "not saved". Pressing again does not store it twice. | All | `tests/offline-save-unconfirmed.test.js`, review |
| A wait ends, in a result or in an error with a retry. | All | Review |
| A success that changes nothing visible says so. | All | Review |
| A failed load is never shown as an empty list. | All | `tests/failed-load-not-empty-9465.test.jsx` |
| Words typed and not sent are there again when the person comes back to the form. They stay in memory only, for that person, role and campaign, and are gone after sign-out. | Signed-in, Apps | Review |
| Closing a form, changing role or signing out asks once before it drops typed words, and only when there are some. | Signed-in | Review |
| On a page without an account nothing typed is stored. Leaving asks first when something is typed and not sent. | Public | Review |
| An edit never puts back what a colleague changed meanwhile. The form names the changed field, shows the newer value and keeps the typed one. | Signed-in, Apps | Review |
| Each screen covers loading, empty, error, success, long text and access that was taken away. | All | Review |
| A warning stands next to the thing it is about, only where it applies. | All | Review |
| The demo is marked once, in the frame of the screen. Its data carries no "sample" or "preview" words, and it is never shown as live. | Public, Apps | Review |

### 2.2 Privacy on a screen

| Rule | Where | Checked by |
| --- | --- | --- |
| Participation is private by default. A public page never collects a coworker's name, card counts or claims about an employer. | All | Review |
| A filter or a layout only rearranges what the person may already see. | Signed-in, Apps | Database tests |
| A figure about a small group is "Hidden", with the reason. It is never zero, a dash or a missing bar. | Signed-in, Apps | `tests/analytics-hidden-figures.test.jsx` |
| Where a total would let somebody work out the hidden figure, the whole chart is withheld and one line says why. | Signed-in, Apps | `tests/goal-breakdown-small-group-floor.test.jsx` |
| Link to a private record instead of copying its text. | Signed-in, Apps | Review |
| No names, message text, keys or device tokens in logs or in notification text. | All | Review |

### 2.3 Language

| Rule | Where | Checked by |
| --- | --- | --- |
| Plain language: the next action, the date and the outcome. No jargon without an explanation. | All | Review |
| English and Spanish are both complete, and Spanish ships with the change. | All | `apps/mobile/src/lib/nativeUiCoverage.test.ts`, `tests/public-spanish.test.js` |
| Both languages fit: nothing clipped, overlapping or cut off. | All | `scripts/visual-audit.mjs`, review |
| Spanish speaks to the reader as `tú`, never `usted` on the same screen. Legal text keeps its own wording in both languages. | All | `tests/es-usted-census.test.js` |
| A role has one name everywhere, with a capital (table below). A Spanish role name that has a feminine form uses the "/a" form. | All | `tests/role-names-standard.test.js`, `tests/one-name-per-role.test.js` |
| In Spanish a ballot is "votación", a quick poll is "encuesta rápida" and a campaign is "campaña". | All | `tests/spanish-vote-words.test.js`, `apps/mobile/src/lib/spanishVoteWords.test.ts` |
| The website and apps use organizing words: issue, campaign, committee, card. They do not use the words of an existing contract before there is one. | All | Review |
| Words an organization wrote itself fall back to English when a translation is missing. Product text never does. | All | Review |
| A search for a person finds the name with or without accents and capitals, and shows it as it was saved. | Signed-in, Apps | Review |
| No sentence says or implies that a named person belongs to or works for a union. | All | Review |

| Role in English | Role in Spanish |
| --- | --- |
| Committee member | Miembro del comité |
| Campaign lead | Líder de campaña |
| Advisor | Asesor/a |
| Admin | Administrador/a |
| Campaign chair | Presidencia de campaña |

### 2.4 Accessibility, sizes, targets and states

| Rule | Where | Checked by |
| --- | --- | --- |
| WCAG 2.2 level AA: text labels, real buttons and links, keyboard and screen reader support, and a layout that survives zoom. | All | `tests/dialog-accessibility.test.jsx`, review |
| Nothing relies on color alone. | All | `tests/status-tone-chip.test.jsx`, review |
| No text under 11px. | All | `tests/density-floor.test.js`, `apps/mobile/src/theme/textFloor.test.ts` |
| A text field on phone web is at least 16px, so the browser does not zoom the page. | Phone web | `tests/input-zoom-floor.test.js` |
| Touch targets are at least 48 by 48 in the apps and on phone web, and 44 by 44 on a desktop page. | All | `scripts/visual-audit.mjs`, `apps/mobile/src/lib/switchTouchTargets.test.ts`. Not met yet: the website controls in `config/visual-audit-baseline.json` |
| Keyboard focus shows on every control: one solid ring, 3px wide, 2px outside the control, in the theme's ring color, and in gold on a dark band. Inside a clipped row it may sit inside. | All | `tests/auth-state-focus-ring.test.js`, review. Not met yet: about a third of the signed-in website's rings are 2px |
| Every control has hover (website), focus, pressed, selected, loading, disabled and error states. | All | Review |
| A result, a count or a failure that appears later is announced. On the website use `SpokenMessage`; `role="status"` is only for a line that says something is loading. | All | `tests/spoken-message.test.jsx`. Not met yet: older result lines on the website |
| A spoken result holds the outcome only, never a private note, a name or a number. | Apps | Review |
| When a notice or a window closes, focus goes to the place it came from or to the heading of that part, not to the top of the page. | All | `tests/dialog-close-focus.test.jsx` |
| At the largest text size in the phone's settings nothing is clipped and every control can be reached. | Apps | `apps/mobile/src/components/bottomSheetLargeText.screen.test.tsx`, review |

### 2.5 Time and dates

[Time zones per group](time-zones-per-group.md) is the full contract.

| Rule | Where | Checked by |
| --- | --- | --- |
| Every group has its own named time zone. Nothing falls back to Eastern time, and the browser or the phone is never asked. | All | `tests/fixed-zone-inventory.test.js`. Not met yet: the files in `config/fixed-zone-inventory.json` |
| A record uses the clock of the group it belongs to. A person's own reminders and messages use their own group's clock. | Signed-in, Apps | `tests/zone-time.test.js` |
| Every time shown carries its zone label. In a list where all rows share one zone, the column header names it once. | All | `tests/times-show-their-zone-9530.test.jsx` |
| When an event belongs to a group on another clock, both labelled times show. | Signed-in, Apps | Review |
| A date that is a day, such as a deadline or an election day, never shifts with the reader's zone. | All | `tests/zone-time.test.js` |
| A form names the clock it uses, refuses an hour that daylight saving skips and keeps what was typed when the clock cannot be read. | Signed-in, Apps | Review |
| "Overdue" and "today" change at midnight on the record's own clock, also on a screen left open. | Signed-in, Apps | `tests/zone-midnight-rollover.test.jsx` |
| Quiet hours and reminder times follow the person's own group. | All | Database tests |

### 2.6 Colors, typefaces and the mark

| Rule | Where | Checked by |
| --- | --- | --- |
| Every color comes from a token: `src/sg-tokens.css` on the website, `apps/mobile/src/theme/` in the apps. No raw color in a stylesheet or a component. | All | `tests/edition-colors.test.js`. Not met yet: the raw colors listed per file in `config/edition-colors.json` |
| The values are locked in `config/edition-colors.json`. A pull request that changes one has that as its purpose and changes the lock with it. | All | `tests/edition-colors.test.js` |
| The website and the apps keep their own values for the same role. Do not copy one into the other. | All | `tests/edition-colors.test.js` |
| The mark comes from the shared `BrandMark` component. Somebody who runs their own copy sets their own name and mark; see [`TRADEMARKS.md`](../../TRADEMARKS.md). | All | Review |
| Icons come from the shared icon components, in the text color. An icon without a visible label has a spoken one. | All | Review |

### 2.7 One theme, light only

| Rule | Where | Checked by |
| --- | --- | --- |
| There is one theme, for every role. There is no theme picker. | All | `tests/edition-colors.test.js`, `apps/mobile/src/theme/themeRegistry.test.ts` |
| Every screen is light, whatever the device is set to. Nothing reads the device's dark setting. | All | `tests/edition-colors.test.js`, `apps/mobile/src/theme/ThemeProvider.lightOnly.test.ts` |
| The dark palette in the phone files is not shown. It stays tested so that it can be used later. | Apps | `apps/mobile/src/theme/contrast.test.ts` |
| The public pages have two versions of one layout, one with a green header and one on paper. Both use the same tokens. | Public | `tests/edition-colors.test.js` |

### 2.8 Using color

| Rule | Where | Checked by |
| --- | --- | --- |
| Text has a contrast of at least 4.5 to 1 with what is behind it. Large text and the edge of a control need 3 to 1. Measure it. | All | `npm run contrast:audit`, `apps/mobile/src/theme/contrast.test.ts` |
| Green is the main action. Gold is an accent: never a button, and never letters on a light surface. | All | Review |
| A status is a word on its soft color, one of five tones (table below). | All | `tests/status-tone-chip.test.jsx` |
| Red means late or wrong and nothing else. | All | Review |
| The tone follows what the reader has to do. The same state can be amber for the person who must act and blue for everybody else. | Signed-in, Apps | Review |

| Tone | Means | Example |
| --- | --- | --- |
| Red | Late or wrong | Overdue |
| Amber | You owe something, or it is soon | Needs review |
| Blue | Moving, nothing needed from you | In progress |
| Green | Finished well, or in good order | Completed |
| Grey | Ended without being done, or not started | Cancelled |

### 2.9 Type

| Rule | Where | Checked by |
| --- | --- | --- |
| Headings and the product name are Archivo 800. Text and controls are Public Sans. | All | `tests/app-fonts.test.js`, `apps/mobile/src/theme/typefaceSweep.test.ts` |
| On the website numbers in tables, codes and small capital labels are Spline Sans Mono. The apps use Public Sans with figures of equal width. | All | `tests/edition-colors.test.js`, review |
| Georgia stays only where a design already has it. | Public | Review |
| New website text uses the `--sg-type-size-*` scale: 13, 15, 17, 21, 28 and 44px. | Public, Signed-in | Review. Not met yet: older sheets use sizes in between |
| The fonts are served by the site itself, never by another company. | All | `tests/app-fonts.test.js` |

### 2.10 Motion

| Rule | Where | Checked by |
| --- | --- | --- |
| Motion plays once, on an arrival or an action, and explains what changed. | All | Review |
| With Reduce Motion on, nothing moves and everything stands in its final place. Scripts read the setting from `src/lib/reducedMotion.js` or `useReduceMotion()`. | All | `tests/reduced-motion-guard.test.js`, `apps/mobile/src/lib/hatSwitcherSheetMotion.test.ts` |
| Only these may repeat: the dot that marks something live, the glow of an urgent notice, the sign-in drawing, the news strip and the light on the demo control. The sign-in drawing and the news strip have a pause button. | All | Review |
| A loading indicator may repeat while the wait lasts. | All | Review |
| Switching tabs may play the arriving view once more. | Signed-in | Review |
| Times and easing come from the `--sg-motion-*` tokens. No animation library is added. | Public, Signed-in | Review |

### 2.11 Charts

| Rule | Where | Checked by |
| --- | --- | --- |
| Categories take the series colors in their fixed order. One measure is one color. | All | `tests/pulse-web-chart-trio.test.js`, `apps/mobile/src/theme/chartPalette.test.ts` |
| Words and numbers on a chart are in the text color, not the series color. | All | Review |
| A chart card has one main figure, a legend with values and one plain sentence that says what it means. | Signed-in, Apps | Review |
| A scale ends on a round number with about a tenth of room above the tallest bar. Measures of different kinds never share a scale. | All | Review |
| A point can be chosen by touch and by keyboard, with the chart still in view, and its value is read aloud. | Signed-in, Apps | Review |
| A chart explains a change only when the data shows the reason. It never guesses at a cause. | Signed-in, Apps | Review |
| A group under the floor is "Hidden" (2.2). Real small shares read "under 1%", never 0%. | Signed-in, Apps | `tests/pareto-chart-kind.test.jsx` |
| A chart that names a person cannot be shared. | Signed-in, Apps | Review |
| Charts draw in once, and not in print or with Reduce Motion on. | All | `tests/chart-arrival.test.jsx` |

### 2.12 Cards

| Rule | Where | Checked by |
| --- | --- | --- |
| Content stands on white cards on the page color, with the shared soft shadow. | All | Review |
| A card may hold one level of inner tile for grouped facts. Nothing else is boxed inside that tile. | All | Review |
| A card is titled by its subject. Its state is one chip, and its number and time stand on one line. | Signed-in, Apps | Review |
| Cards in one row have the same height with their buttons on the bottom edge. A last card alone fills its row. | Signed-in | `tests/last-card-span-page8.test.js`, review |
| A long list, or one with a wide gap between label and value, has a line between its rows. | All | Review |
| A worker's page opens simple: one main figure and at most three small ones before the first action. Staff pages may be dense. | Signed-in, Apps | `tests/hero-figure-largest-number.test.js` |
| A person can arrange their own Home, without dragging if they prefer, and can put it back. | Signed-in | `tests/home-board-focus-switch.test.jsx` |
| The current item in a list has a check, and a screen reader hears that it is the current one. | Apps | Review |

### 2.13 What each surface owes

| Rule | Where | Checked by |
| --- | --- | --- |
| The desktop website and both apps get the full design. Phone web has to work, but is not designed for its own sake. | All | Review |
| The apps are native. They are never a web page in a frame, and they do not open a browser without saying so. | Apps | [Web shell and native mobile](web-shell-and-native-mobile.md) |
| A check on a simulator does not count as a check on a phone. Say which one you used. | Apps | Review |

### 2.14 Spacing, widths and layers

| Rule | Where | Checked by |
| --- | --- | --- |
| Spacing is one of 4, 8, 12, 16, 20, 24, 32 and 48: the `--sg-space-*` tokens on the website, `spacing` in `apps/mobile/src/theme/tokens.ts`. | All | Review. Not met yet: older sheets use values in between |
| A page layout changes at 480, 768, 1024 or 1280px. A self-contained part may use a container query instead. | Public, Signed-in | Review. Not met yet: older sheets use many other widths |
| Layers, from low to high: sticky bars 10, rail and tab bar 40, drawers and sheets 60, windows 80, search palette 90, toasts and the skip link 100. | Public, Signed-in | Review. Not met yet: older sheets use other numbers |
| A new style does not need `!important` or a doubled selector. Change the shared part instead. | Public, Signed-in | Review |

### 2.15 Forms, tables and messages on the page

| Rule | Where | Checked by |
| --- | --- | --- |
| Labels stand above fields, help below. Required fields and limits show from the start. | All | Review |
| A field is checked when the person leaves it and on submit. Its error goes away as soon as it is right. | All | Review |
| An error stands under its field and is tied to it for a screen reader. A failed submit moves focus to the first field to fix. | All | Review |
| In a wide card related fields stand side by side, two or three to a row, and in one column on a narrow screen. | Signed-in | Review |
| A step with consequences is confirmed in the product's own window, which says what happens, to whom, and whether it can be undone. Never the browser's `confirm`, `alert` or `prompt`. | Public, Signed-in | Review. Not met yet: 27 browser questions in 16 website files |
| A list tells apart: loading, nothing yet, nothing matches the filter, could not be loaded. Each has its own words, and the last has Try again. | All | `tests/empty-pages-first-unit.test.jsx`. Not met yet: screens that write their own line |
| "Nothing matches" offers to clear the filter. "Nothing yet" offers the first step to a person who may take it. | All | Review |
| A table has real column headers with a scope, numbers set to the right, sorting with a button, and its own sideways scroll or stacked rows on a narrow screen. | Public, Signed-in | `tests/legal-reader-tables.test.jsx` |
| A long list comes in pages, or with Load more. | All | Review |
| A short confirmation is a toast: four to six seconds, longer with Undo, and it never takes the focus. | Public, Signed-in | `tests/action-toast.test.jsx` |
| A failure or a refusal stays on the page beside its control. It is never only a toast. | All | Review |

### 2.17 Buttons, corners and margins

| Rule | Where | Checked by |
| --- | --- | --- |
| Four kinds of button: green for the main action, white with a green edge for the others, underlined text for a quiet one, white with a red edge for one that removes or revokes. All have 10px corners. | All | `tests/button-system-b-area7.test.js`, `tests/button-system-b-area8.test.js` |
| On a dark band the main button is white with green text, and the second has a white edge. | Public, Signed-in | Review |
| A disabled button has a dashed pale edge and a grey label, with its reason under it. | All | `tests/blocked-button-reason.test.jsx` |
| Only the button doing the work shows that it is busy. | All | Review |
| Use the shared `Button` on the website and in the apps. A vendor's sign-in button keeps the vendor's rules. | All | Review |
| Corners are 10 for fields and buttons and 16 for cards. Pills are for chips and tags only. | All | `tests/theme-corners-headings-layout.test.jsx` |
| Beige is a surface, never a button. | All | Review |
| A card has a light hairline. Only fields and buttons have the strong edge. | All | `tests/theme-corners-headings-layout.test.jsx` |
| Three or more buttons that do not fit in a row go two to a line, then one to a line. A word is never broken to fit. | Apps | Review |
| A phone page has at least 20 on each side, and text in a card starts 16 in. | Apps | `apps/mobile/src/theme/signedOutLayout.test.ts` (signed-out screens), review |

### 2.18 One list of functions

| Rule | Where | Checked by |
| --- | --- | --- |
| `config/function-map.json` lists every function with its name in both languages, its website address and its screen in the apps. Menus take their names from it. | All | `tests/function-map-website-menus.test.js`, `apps/mobile/src/lib/functionMap.test.ts` |
| A new, renamed or removed function changes that list in the same pull request. | All | `tests/function-map-website-menus.test.js` |

## Part 3. Each surface

### 3.2 The public website

| Rule | Where | Checked by |
| --- | --- | --- |
| Every page has the same header, the same footer and one way to change language in place. The name shows once. | Public | `tests/standalone-language-switch.test.jsx` |
| Every page sits in one page width, 1600px with its margins (`--ug-wrap`). Running text stops at about 75 characters a line. | Public | `tests/site-standard-page-width.test.jsx` |
| The band at the top holds a small label, the title and at most one line. | Public | Review |
| The content is one white card with at most one level of tile in it. | Public | Review |
| Page title, section heading and entry heading get smaller in that order, from the `--sg-public-type-*` tokens. | Public | Review |
| Links look like links: underlined, and 48px tall to the touch on a phone. | Public | Review |
| A page with five or more sections has an "On this page" list. It stays in view on a desktop, and is the first, folded row of the card on a phone. | Public | `tests/public-document-phone-contents.test.jsx` |
| Every page ends the same way: related pages, one contact line in the same words, Back to top. | Public | Review |
| There are two footers. Pages with one form use the short one; the others use the full one. | Public | Review |
| No heading or paragraph ends on a line with one word. Dates, versions and addresses do not split. | Public | Review |
| No legal paragraph runs past about eight lines, and three or more items are a list. Legal pages use no engineering words. | Public | Review. Not met yet: see Privacy and AI disclosure |
| Registers, storage lists, retention times and known exceptions are tables with the same columns in every row. | Public | `tests/legal-reader-tables.test.jsx` |
| A fact that is not settled shows as a status word beside its item. | Public | `tests/legal-reader-tables.test.jsx` |
| Routes and facts are cards or rows, not paragraphs. | Public | `tests/contact-page.test.jsx`, review |
| A form page has one form card, fields drawn by the site, and one main button, 48px tall. | Public | Review |
| A page that does one thing, such as checking a receipt, uses one notice card, with an error as one line and one next step. | Public | Review |
| The public site claims only what exists: no store badge, price, address or policy term that the operator has not published. | Public | Review |
| The public site never turns into the demo. The demo has its own address. | Public | [Web shell and native mobile](web-shell-and-native-mobile.md) |

### 3.3 The signed-in website

| Rule | Where | Checked by |
| --- | --- | --- |
| There is one rail on the left. It shows one desk at a time, and its groups are named for the job. | Signed-in | Review |
| The content fills the width beside the rail, up to the one page width. There is never a phone frame beside it. | Signed-in | [Web shell and native mobile](web-shell-and-native-mobile.md) |
| A link, the history or a bookmark never puts a person into a role they did not choose or do not hold. | Signed-in | Review |
| Every page has an "About this page" panel: one sentence on what it is for, and its tools. It stands above the page, and after it at phone width. | Signed-in | `tests/page-explainers.test.jsx` |
| Each function has its own page. Long lists are cut into pages. | Signed-in | Review |
| No page is bare text. Each one sits in the theme's cards and panels. | Signed-in | Review |
| A figure that could not be read is left out or said in a line. It is never zero. | Signed-in | `tests/failed-load-not-empty-9465.test.jsx` |
| A badge whose count is only partly known shows the known part with a plus, and says why to a screen reader. | Signed-in | Review |
| On a wide page a short side column stays in view while the long list scrolls. One that is taller than the window goes above the list. | Signed-in | `tests/sticky-side-layout-page8.test.js` |
| A window keeps focus inside, closes with Escape and has a Close of 48 by 48. | Signed-in | `tests/dialog-accessibility.test.jsx`, `tests/dialog-close-target-geometry.test.jsx` |

### 3.4 Phone browsers

| Rule | Where | Checked by |
| --- | --- | --- |
| At 320px wide the page does not scroll sideways, nothing is cut off and there is a visible way to move around. | Phone web | `scripts/visual-audit.mjs` |
| The same holds down to 195px, which is a phone at 200 percent zoom. Those rules live in `src/zoomedPhone/` and load only there. | Phone web | `tests/zoomed-phone.test.js` |
| A month calendar or a wide table may scroll inside its own box. | Phone web | Review |
| The buttons of a form stay above the floating tabs. | Phone web | Review |
| At phone width (up to 767px) the work comes first: "About this page" closes the page, in the reading and the focus order too. On Tasks the order is view tabs, search, board, "Also needs you", "Plan an action", "Archived", then "About this page". | Phone web | `tests/page-help-last-at-phone-width.test.jsx` |
| At 600px and narrower "About this page" folds to its one sentence, with the tools one tap away. | Phone web | `tests/page-explainer-folds-at-phone-width.test.jsx` |

### 3.5 The iPhone and Android apps

| Rule | Where | Checked by |
| --- | --- | --- |
| The tab bar is the platform's own on iPhone: Home, My work, Guide, Campaign, Account, in that order. | Apps | [Web shell and native mobile](web-shell-and-native-mobile.md), review |
| No bar, line, blur or gradient at the top or bottom edge of a screen. Content scrolls from edge to edge. | Apps | `apps/mobile/src/components/chromeEdgeBands.test.ts`, `apps/mobile/src/components/chromeContract.test.ts` |
| At rest nothing sits under the notch, the clock or the home indicator, and the last row clears the tab bar. | Apps | Review |
| A page opened from another has its title on one row beside Back. | Apps | `apps/mobile/src/components/chromeContract.test.ts` |
| Swiping back and Android's Back both return one page, once. The few exceptions are listed in the check and have a visible Back. | Apps | `apps/mobile/src/components/backSwipeAllowlist.test.ts` |
| A choice opens in the shared sheet from the bottom. It closes by dragging, a tap outside, Back or its Close button, and focus returns to where it was. | Apps | `apps/mobile/src/components/bottomSheet.screen.test.tsx`. Not met yet: some choices still open in the phone's own menu or window |
| The buttons of a sheet stay above the keyboard, and the field being typed in stays in view. | Apps | `apps/mobile/src/components/bottomSheet.screen.test.tsx` |
| Depth has four levels: page, cards, floating controls, sheets. They come from `theme/elevation.ts`. | Apps | `apps/mobile/src/theme/revealedShadow.test.ts`, review |
| Signed-out screens keep fields, buttons and text in one centered column, at most 320 wide. | Apps | `apps/mobile/src/theme/signedOutLayout.test.ts` |
| A switch between sections is equal parts across the width. At large text the parts stack, and a word is never broken. | Apps | Review |
| When two-step sign-in runs out, the page and the typed words stay, and the app asks for the code. | Apps | Review |
| Turning the phone, folding it or changing the text size keeps the page, the draft and the place in it. | Apps | `apps/mobile/src/components/fontScaleRelayout.test.ts`, review |
| The demo shows the role switcher. An account that is signed in to a live organization does not. | Apps | Review |

### 3.6 Outside the screen

| Rule | Where | Checked by |
| --- | --- | --- |
| A push or an email says that something happened and where to see it. The detail stays in the app. An event's title and date are the one exception, in email to people who may see them. | All | Review |
| A link in a notice opens the thing it names, or says why it cannot. | All | Review |
| An email has one action, goes out in the person's language, reads without images and, unless it is about account security, has a way to stop it. | All | Review |
| A widget or a lock screen shows counts only. Never a name or a message. | Apps | Review |
| A widget says when it was last updated. | Apps | Review |
| A badge count matches what is behind it. | All | Review |
| A printed page is dark text on white with no menus. It names the organization, the page, and the date and time with its zone. | Signed-in | Review |
| The not-found page keeps the header and footer, with one sentence and two ways out. | Public | `tests/not-found-view.test.jsx` |
| The offline page has the mark, one sentence in each language and one Try again button. It offers only what works offline. | Public, Apps | Review |
| An error page never shows a code, a file name or developer text as its message. | All | Review |

## How this list is kept

- A change to a screen follows the rows above. When the change is meant to
  differ, edit the row in the same pull request and say "This changes a
  standard: from X to Y" in the description.
- When you fix something marked "Not met yet", take the mark away in the same
  pull request. When you find a screen that breaks a row, add the mark and name
  the place.
- A new rule needs a place where it applies and a way to check it. Prefer an
  automated check.
- Keep each rule to one row, in plain words, with no names of people.
