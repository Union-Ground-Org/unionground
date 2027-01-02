import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DateTimeField } from '../components/DateTimeField';

export default function FollowUpDateField({ label, value, timeZone, disabled, onChange }: {
  label: string; value: Date | null; timeZone: string; disabled: boolean; onChange: (value: Date) => void;
}) {
  const { top, bottom } = useSafeAreaInsets();
  // The iOS picker dismisses on its own backdrop; its dismissing tap cannot
  // reach the reminder form beneath it. Android keeps the system dialog.
  return <DateTimeField label={label} value={value} timeZone={timeZone} disabled={disabled}
    minimumDate={new Date()} isolatedPickerInsets={{ top, bottom }} onChange={onChange} />;
}
