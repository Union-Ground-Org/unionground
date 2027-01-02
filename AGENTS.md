# Working in this repository

Rules for everyone who changes the code, people and coding agents alike.
Setting up, pull request steps and the contributor agreement are in
[`CONTRIBUTING.md`](CONTRIBUTING.md).

## What this is

The public edition of Union Ground: a website and two phone apps for workers
who are forming a union. Its words and screens are about organizing: issues,
campaigns, committees, cards, recognition. It does not act as if a contract
already exists. [`PRODUCT.md`](PRODUCT.md) says more.

| Part | Where |
| --- | --- |
| Website | `src/`, `public/` |
| iPhone and Android app | `apps/mobile/` |
| Server functions | `api/` |
| Database | `supabase/` |
| Rules by area | [`docs/contracts/`](docs/contracts/README.md), [`docs/conventions/`](docs/conventions/) |

Read the contract for the area before you change it.

## Before you open a pull request

- **One change per pull request**, on a branch, with a test. A bug fix brings a
  test that fails without the fix. Code that the change replaces goes out in
  the same pull request.
- Run the tests for the files you changed and for the files that import them,
  then these:

  ```sh
  npx vitest run --pool=threads <test files>
  npx eslint <files you changed>
  npm run verify:conventions
  npm run contrast:audit        # when a color, a theme alias or a pair changes
  ```

  In `apps/mobile`: `npm run typecheck` and `npx vitest run <test files>`.
- Say in the description what you ran and what you looked at on a running
  screen. If you could not check something, say that.

## Before every push

This repository is public. What you push can be copied within seconds.

- **Secrets.** Run `npm run security:scan` (it needs Docker). Never commit an
  `.env.local` file, a key, a token or a signing file.
- **Private terms.** Run
  `npx vitest run --pool=threads tests/provider-boundary.test.js`, which
  refuses known private addresses and project names. Then read your own diff
  for what no check knows: a real person's name, a workplace, a private
  address, a path on your computer. Use made-up examples.

## How screens look and behave

[`docs/contracts/standards-index.md`](docs/contracts/standards-index.md) is the
list. Read the sections for the surface you change. A change follows the list,
or it corrects the line in the same pull request and says so.

**Colors are locked.** [`config/edition-colors.json`](config/edition-colors.json)
holds every color value and typeface, and `tests/edition-colors.test.js` fails
when one changes, when a theme is added or when a stylesheet writes a color of
its own. Use the tokens in `src/sg-tokens.css` and `apps/mobile/src/theme/`. Do
not edit the lock to make a test pass: a color change is a pull request of its
own.

English and Spanish ship together.

## Security problems

Do not open an issue, a pull request or a discussion about a security problem.
Follow [`SECURITY.md`](SECURITY.md) to report it privately.
