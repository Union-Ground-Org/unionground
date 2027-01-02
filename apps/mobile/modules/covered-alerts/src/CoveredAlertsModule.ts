import { NativeModule, requireOptionalNativeModule } from 'expo';

declare class CoveredAlertsModule extends NativeModule {
  /** Hides open system alerts under the lock; afterwards shows them again (`keep`) or closes them unanswered. */
  coverAlertsAsync(covered: boolean, keep: boolean): Promise<void>;
}

/** Null in a build made before this module. */
export default requireOptionalNativeModule<CoveredAlertsModule>('CoveredAlerts');
