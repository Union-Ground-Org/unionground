import { createContext } from 'react';
import type { NativeLanguage } from './nativeUiCopy';

export const NativeLanguageContext = createContext<NativeLanguage>('en');
