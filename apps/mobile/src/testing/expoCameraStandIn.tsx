import { createElement as h } from 'react';
import { View } from 'react-native';

// #14589: expo-camera needs the native camera; screen tests get this stand-in
// (vitest.config.mts alias). A test sets the permission answer and delivers a
// QR read through `cameraStandIn.scan`, the latest onBarcodeScanned handler.
type Permission = { granted: boolean; canAskAgain: boolean; status: 'granted' | 'denied' | 'undetermined' };
type Scan = ((result: { data: string; type: string }) => void) | null;
export const cameraStandIn: { permission: Permission | null; requests: number; answer: Permission | null; scan: Scan; mountError: (() => void) | null } = {
  permission: { granted: true, canAskAgain: true, status: 'granted' },
  requests: 0,
  answer: null,
  scan: null,
  mountError: null,
};

export function resetCameraStandIn() {
  cameraStandIn.permission = { granted: true, canAskAgain: true, status: 'granted' };
  cameraStandIn.requests = 0;
  cameraStandIn.answer = null;
  cameraStandIn.scan = null;
  cameraStandIn.mountError = null;
}

export function useCameraPermissions() {
  const request = async () => {
    cameraStandIn.requests += 1;
    if (cameraStandIn.answer) cameraStandIn.permission = cameraStandIn.answer;
    return cameraStandIn.permission;
  };
  return [cameraStandIn.permission, request, request] as const;
}

export function CameraView({ onBarcodeScanned, onMountError, children }: { onBarcodeScanned?: Scan; onMountError?: () => void; children?: React.ReactNode }) {
  cameraStandIn.scan = onBarcodeScanned ?? null;
  cameraStandIn.mountError = onMountError ?? null;
  return h(View, { testID: 'camera-view' }, children);
}

export type BarcodeScanningResult = { data: string; type: string };
