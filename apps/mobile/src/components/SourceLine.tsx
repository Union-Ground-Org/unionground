import { useState } from 'react';
import { Linking, View } from 'react-native';
import { Text } from './Text';
import { Body, Button } from './ui';
import { spacing } from '../theme/tokens';
import { useTheme } from '../theme/ThemeProvider';
// The native copy stays bounded and is checked against every web source-line
// string. The provenance model itself is shared, without a web catalogue.
import { nativeUiText, type NativeUiKey } from '../lib/nativeUiCopy';
import { sourceLineModel, type SourceLineEntry } from '../../../../src/lib/sourceLine.js';

type Language = 'en' | 'es';

const sourceLineKeys = {
  "sourceLine.label": "Source:",
  "sourceLine.retrieved": "retrieved {date}",
  "sourceLine.opensNewTab": "{publisher}, opens in a new tab",
  "sourceLine.opensBrowser": "{publisher}, opens in your browser",
  "sourceLine.inputs": "Inputs ({count})",
  "sourceLine.hideInputs": "Hide inputs",
  "sourceLine.inputReference": "Record {reference}",
  "sourceLine.unavailable": "Source record missing. This item cannot be traced to its source.",
  "sourceLine.openFailed": "The source could not be opened."
} satisfies Record<string, NativeUiKey>;
function sourceLineT(language: Language, key: keyof typeof sourceLineKeys, vars: Record<string, string | number>): string {
  return nativeUiText(language)(sourceLineKeys[key], vars);
}


// REQ-UNIONGROUND-PROVENANCE-CONTRACT-20261012: the native source line,
// "Source: <publisher>, retrieved <date ET>", the publisher opening the
// captured URL, and for a computed or authored item a toggle that lists its
// inputs. A record that cannot be shown says so. docs/conventions/provenance.md.
function SourceText({ entry, language, onOpen }: { entry: SourceLineEntry; language: Language; onOpen: (href: string) => void }) {
  const theme = useTheme();
  return <>
    <Text
      accessibilityRole="link"
      accessibilityLabel={sourceLineT(language, 'sourceLine.opensBrowser', { publisher: entry.publisher })}
      onPress={() => onOpen(entry.href)}
      style={{ color: theme.foreground, textDecorationLine: 'underline' }}
    >{entry.publisher}</Text>
    {entry.title ? ` · ${entry.title}` : ''}
    {`, ${sourceLineT(language, 'sourceLine.retrieved', { date: entry.retrieved })}`}
  </>;
}

export function SourceLine({ provenance, inputs = [], language }: { provenance: unknown; inputs?: unknown[]; language: Language }) {
  const [expanded, setExpanded] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);
  const model = sourceLineModel(provenance, { lang: language, inputs });
  if (!model) return <Body accessibilityRole="text">{sourceLineT(language, 'sourceLine.unavailable', {})}</Body>;
  const open = (href: string) => {
    setOpenFailed(false);
    void Linking.openURL(href).catch(() => setOpenFailed(true));
  };
  return <View style={{ gap: spacing.xs }}>
    <Body muted>{`${sourceLineT(language, 'sourceLine.label', {})} `}<SourceText entry={model} language={language} onOpen={open} /></Body>
    {model.inputs.length ? <>
      <Button
        variant="secondary"
        label={expanded ? sourceLineT(language, 'sourceLine.hideInputs', {}) : sourceLineT(language, 'sourceLine.inputs', { count: model.inputs.length })}
        onPress={() => setExpanded((value) => !value)}
      />
      {expanded ? model.inputs.map((input) => <Body key={input.key} muted>
        {'publisher' in input
          ? <SourceText entry={input} language={language} onOpen={open} />
          : sourceLineT(language, 'sourceLine.inputReference', { reference: input.reference })}
      </Body>) : null}
    </> : null}
    {openFailed ? <Body accessibilityRole="alert">{sourceLineT(language, 'sourceLine.openFailed', {})}</Body> : null}
  </View>;
}
