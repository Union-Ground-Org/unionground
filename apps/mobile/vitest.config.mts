import { defineConfig } from 'vitest/config';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { legalPendingManifestPlugin } from '../../scripts/lib/legal-pending-manifest.mjs';

const require = createRequire(import.meta.url);

// Set the time zone before workers start so local-date fixtures use the same day on every host.
process.env.TZ = 'UTC';

// typeCoverageRatchet.test.ts measures the whole app in a process of about
// 2.6 GB. Vitest runs large files first, which put it beside
// caseQueueActiveCases.screen.test.tsx (2.7 GB for its 10,000-row lists): too
// little room to spare on the 8 GB CI runner. Its turn comes halfway, when only the
// smaller files are left: they are light, and on CI they take the other worker
// about as long as this one file takes.
export function ratchetHalfway<File extends { moduleId: string }>(sorted: File[]): File[] {
  const isRatchet = (file: File) => file.moduleId.endsWith('/typeCoverageRatchet.test.ts');
  const others = sorted.filter((file) => !isRatchet(file));
  return others.toSpliced(Math.floor(others.length / 2), 0, ...sorted.filter(isRatchet));
}

export class MemoryAwareSequencer extends BaseSequencer {
  override async sort(files: TestSpecification[]) {
    return ratchetHalfway(await super.sort(files));
  }
}

export default defineConfig({
  // Vitest resolves shared .js files; Metro selects .native.js and uses its
  // own directory context. Give the test graph the same actual declarations.
  plugins: [legalPendingManifestPlugin(fileURLToPath(new URL('../..', import.meta.url)))],
  // Mobile CI installs only this package. Cross-boundary JPEG regressions run
  // the real server inspector with this package's pinned test dependencies.
  resolve: {
    alias: [
      { find: 'fflate', replacement: require.resolve('fflate') },
      { find: 'saxes', replacement: require.resolve('saxes') },
      { find: 'sharp', replacement: require.resolve('sharp') },
      // Shared web hooks resolve the mobile renderer's React even when only
      // apps/mobile dependencies are installed, as in the CI mobile job.
      { find: /^react$/, replacement: require.resolve('react') },
      // #13210: PressableScale's native press (gesture handler + Reanimated)
      // needs the native runtime; tests get stand-ins that keep Pressable's
      // presses and draw the resting style (src/testing).
      { find: /^react-native-gesture-handler$/, replacement: fileURLToPath(new URL('./src/testing/gestureHandlerStandIn.tsx', import.meta.url)) },
      { find: /^react-native-reanimated$/, replacement: fileURLToPath(new URL('./src/testing/reanimatedStandIn.tsx', import.meta.url)) },
      // #14589: the safe-area module is untranspiled Flow; the camera and
      // keep-awake modules need the native runtime.
      { find: /^react-native-safe-area-context$/, replacement: fileURLToPath(new URL('./src/testing/safeAreaStandIn.tsx', import.meta.url)) },
      { find: /^expo-camera$/, replacement: fileURLToPath(new URL('./src/testing/expoCameraStandIn.tsx', import.meta.url)) },
      { find: /^expo-keep-awake$/, replacement: fileURLToPath(new URL('./src/testing/expoKeepAwakeStandIn.ts', import.meta.url)) },
    ],
  },
  test: {
    environment: 'node',
    // Screen tests (.test.tsx) execute the screen on the shared React Native
    // stand-in in src/testing (#8319).
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    setupFiles: ['src/test/setup.ts'],
    // Two test files at a time. Vitest's own default leaves a processor for
    // itself, which on the two-processor CI runner left one worker and one
    // processor mostly idle. The workers stay processes (the default pool): threads
    // cannot follow the tests that stub process.env.TZ. Two is also what the
    // runner's 8 GB holds; pass --maxWorkers to use more of a larger machine.
    maxWorkers: 2,
    sequence: { sequencer: MemoryAwareSequencer },
    // As the root suite (vite.config.mjs): CI machines differ in speed, and a
    // scan of the whole source takes half of Vitest's 5 s default on a good
    // one. A hang still ends; local runs keep a tight limit.
    testTimeout: process.env.CI ? 30_000 : 10_000,
    server: {
      deps: { inline: [/\/api\/_lib\/privateFile(?:Safety|Raster)\.js$/] },
    },
  },
});
