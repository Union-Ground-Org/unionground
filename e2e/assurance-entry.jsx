// Dedicated test-build entry. It primes the demo data before the first render;
// production main.jsx never imports it.
import { primeDemoData } from '../src/data/demoData.js';
import { buildDemoDataset, moveLifecycleDatesToToday } from '../src/demo/dataset.js';
import { withStewardAvailabilityFixture } from '../tests/fixtures/retired-pre-bot/src/data/stewardAvailabilityFixtures.js';

if (import.meta.env.MODE !== 'test') throw new Error('Test fixtures only');
moveLifecycleDatesToToday();
// ?fixture=steward-paused|steward-active: the paused-steward proof (#6963).
primeDemoData(withStewardAvailabilityFixture(buildDemoDataset(), new URLSearchParams(window.location.search).get('fixture')));
void import('../src/main.jsx');
