import { Ionicons } from '@expo/vector-icons';
import { cloneElement, isValidElement, type Component, type ReactNode } from 'react';
import type { TextProps } from 'react-native';

import { TextDensityContext } from './textFace';

// An icon is one letter of a font, drawn by React Native's own Text inside the
// icon package, so it needs what the app's Text does on a screen of another
// density (./textFace, record 15492). The package offers no hook for it. This
// wraps the one render every icon goes through, so no screen imports icons
// from anywhere new; src/components/ReadingRegionsProvider.tsx, which gives
// the density, loads it once.
const icon = Ionicons.prototype as Component<object>;
const draw = icon.render;

Object.assign(Ionicons, { contextType: TextDensityContext });
icon.render = function drawAtDensity(this: Component<object>): ReactNode {
  const letter = draw.call(this);
  const density = this.context;
  return typeof density === 'number' && isValidElement<TextProps>(letter)
    ? cloneElement(letter, { key: density, minimumFontScale: density }) : letter;
};
