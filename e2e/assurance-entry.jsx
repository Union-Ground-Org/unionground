// Dedicated test-build entry. Production main.jsx never imports archived data.
import { cloneDemoFormTemplates, primeDemoData } from '../src/data/demoData.js';
import { fallbackData, relativeDemoDates } from '../tests/fixtures/retired-pre-bot/src/data/fallback.js';
import { demoShiftDays, shiftDemoDates, shiftDemoDay } from '../tests/fixtures/retired-pre-bot/src/data/demoDates.js';
import { DEMO_SEED_PROFILE, seedDemoData } from '../tests/fixtures/retired-pre-bot/src/data/demoSeed.js';
import { lifecycleFallback } from '../src/data/lifecycleFallback.js';
import { withStewardAvailabilityFixture } from '../tests/fixtures/retired-pre-bot/src/data/stewardAvailabilityFixtures.js';

if (import.meta.env.MODE !== 'test') throw new Error('Test fixtures only');
// The written dates move to today, so the demo's open work is not all overdue.
const { anchorDate } = DEMO_SEED_PROFILE;
const days = demoShiftDays(anchorDate);
const seeded = seedDemoData(shiftDemoDates(fallbackData, days, anchorDate, relativeDemoDates), { anchorDate: `${shiftDemoDay(anchorDate.slice(0, 10), days)}${anchorDate.slice(10)}` });
const { generatedAt } = lifecycleFallback;
Object.assign(lifecycleFallback, shiftDemoDates(lifecycleFallback, demoShiftDays(generatedAt), generatedAt));
seeded.adminDesk.formTemplates = cloneDemoFormTemplates(fallbackData.adminDesk.formTemplates);
// ?fixture=steward-paused|steward-active: the paused-steward proof (#6963).
const fixtures = withStewardAvailabilityFixture(seeded, new URLSearchParams(window.location.search).get('fixture'));
primeDemoData(fixtures);
void import('../src/main.jsx');
