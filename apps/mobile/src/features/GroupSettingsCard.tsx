// #9491 S5: the settings the chapters of a region or district start from, inside
// the opened group, for an organization Admin on iPhone and Android. A chapter's
// own setting still comes first. Held with per-unit settings: until then the
// server answers nothing and this card shows nothing.
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { textInLanguage } from '../../../../src/lib/bilingualContent.js';
import { ActionsWithDock } from '../components/KeyboardActionDock';
import type { RevealBlock } from '../components/keyboardRevealBlocks';
import { SavedWorkWaiting } from '../components/SavedWorkCheckFailed';
import { TextInput } from '../components/Text';
import { Body, Button, ButtonRow, Card, Heading, Notice, useOutcomeAnnouncement } from '../components/ui';
import { useOutcomeInView } from '../components/useOutcomeInView';
import { withReadDeadline } from '../lib/readDeadline';
import { defineRetainedSurface, useRetainedDraft, type Held } from '../lib/retainedDraft';
import { useNativeUi } from '../lib/useNativeUi';
import { workloadFieldLabel } from '../lib/workloadEntryText';
import {
  readGroupSettings,
  saveGroupSettings,
  type GroupCategory,
  type GroupSettingKey,
  type GroupSettingsAnswer,
  type GroupSettingValues,
} from '../services/groupPlacements';
import { classifyOrganizationGroupError, isStaleMove } from '../services/organizationGroups';
import type { MobileSessionWriter } from '../services/supabase';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';

const KEYS: readonly GroupSettingKey[] = ['forms', 'templates', 'workload'];
const CATEGORY_NAME_LIMIT = 80;
type Failure = 'changed' | 'refused' | 'unconfirmed';
const COPY = {
  en: {
    title: 'Settings its campaigns start from',
    note: 'A campaign that sets its own keeps it.',
    failed: 'The settings of this group could not be read. Try again.',
    retry: 'Try again',
    setting: { forms: 'Forms', templates: 'Task templates', workload: 'Workload categories' },
    here: 'Set in this group',
    from: (group: string) => `Comes from ${group}`,
    fromOrganization: 'Comes from the organization',
    change: 'Change',
    changeOne: (setting: string) => `Change ${setting}`,
    inherit: 'Stop setting it here',
    inheritOne: (setting: string) => `Stop setting ${setting} here`,
    choose: 'Choose what the campaigns in this group start with',
    on: 'Shown',
    off: 'Hidden',
    categoryName: (name: string) => `${name}: category name`,
    up: (name: string) => `Move ${name} up`,
    nameNeeded: 'Give every category a name of up to 80 characters, without angle brackets.',
    visibleNeeded: 'Keep at least one workload category visible.',
    save: 'Save',
    cancel: 'Cancel',
    wait: 'Wait for the current change to finish.',
    unchanged: 'Nothing has changed yet.',
    saved: (setting: string, group: string) => `${setting} saved for ${group}.`,
    cleared: (setting: string, group: string) => `${setting} is no longer set in ${group}.`,
    failure: {
      changed: 'Someone else changed these settings. Nothing was saved. Your choices are still here: check them and save again.',
      refused: 'Nothing was saved. One of these choices is no longer available. Your choices are still here.',
      unconfirmed: 'The save could not be confirmed. Your choices are still here. Try again.',
    },
  },
  es: {
    title: 'Configuración inicial de sus campañas',
    note: 'Una campaña que define la suya la conserva.',
    failed: 'No se pudo leer la configuración de este grupo. Inténtalo de nuevo.',
    retry: 'Intentar de nuevo',
    setting: { forms: 'Formularios', templates: 'Plantillas de tareas', workload: 'Categorías de carga de trabajo' },
    here: 'Definido en este grupo',
    from: (group: string) => `Viene de ${group}`,
    fromOrganization: 'Viene de la organización',
    change: 'Cambiar',
    changeOne: (setting: string) => `Cambiar ${setting}`,
    inherit: 'Dejar de definirlo aquí',
    inheritOne: (setting: string) => `Dejar de definir ${setting} aquí`,
    choose: 'Elige con qué empiezan las campañas de este grupo',
    on: 'Visible',
    off: 'Oculto',
    categoryName: (name: string) => `${name}: nombre de la categoría`,
    up: (name: string) => `Subir ${name}`,
    nameNeeded: 'Da a cada categoría un nombre de hasta 80 caracteres, sin signos de menor o mayor que.',
    visibleNeeded: 'Deja visible al menos una categoría de carga de trabajo.',
    save: 'Guardar',
    cancel: 'Cancelar',
    wait: 'Espera a que termine el cambio actual.',
    unchanged: 'Todavía no ha cambiado nada.',
    saved: (setting: string, group: string) => `${setting}: guardado para ${group}.`,
    cleared: (setting: string, group: string) => `${setting}: ya no se define en ${group}.`,
    failure: {
      changed: 'Otra persona cambió esta configuración. No se guardó nada. Tus elecciones siguen aquí: revísalas y guarda de nuevo.',
      refused: 'No se guardó nada. Una de estas opciones ya no está disponible. Tus elecciones siguen aquí.',
      unconfirmed: 'No se pudo confirmar el guardado. Tus elecciones siguen aquí. Inténtalo de nuevo.',
    },
  },
} as const;

// One setting is changed at a time; what is typed waits in memory through a lock or a tab change.
type SettingsDraft = { key: GroupSettingKey | null; list: string[]; categories: GroupCategory[] };
const NO_DRAFT: SettingsDraft = { key: null, list: [], categories: [] };
const settingsSurface = defineRetainedSurface<Held<SettingsDraft>>('group-settings');
const failureOf = (value: string | null): Failure | null => value === 'changed' || value === 'refused' || value === 'unconfirmed' ? value : null;
const validName = (label: string) => {
  const name = label.replace(/^ +| +$/g, '');
  return name.length > 0 && [...name].length <= CATEGORY_NAME_LIMIT && !/[<>\p{Cc}]/u.test(label);
};

export function GroupSettingsCard({ writer, organizationId, group, reveal }: {
  writer: MobileSessionWriter;
  organizationId: string;
  group: { id: string; path: string };
  reveal: RevealBlock;
}) {
  const { language, t } = useNativeUi();
  const theme = useTheme();
  const copy = COPY[language];
  const [answer, setAnswer] = useState<GroupSettingsAnswer | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<'nameNeeded' | 'visibleNeeded' | null>(null);
  const [outcome, setOutcome] = useState<{ done: boolean; text: string; spoken?: string } | null>(null);
  const running = useRef(false);
  const draft = useRetainedDraft<SettingsDraft>({ surface: settingsSurface, item: group.id, empty: NO_DRAFT, fresh: answer !== null, scope: 'organization' });
  const refused = useRef(draft.refused);
  refused.current = draft.refused;
  // Drawn with the group's name; said without it.
  useOutcomeAnnouncement(outcome?.done ? outcome.spoken ?? null : null);
  const answerLine = useOutcomeInView(outcome, busy);

  useEffect(() => {
    let current = true;
    withReadDeadline(readGroupSettings(writer, organizationId, group.id)).then(
      (next) => { if (current) { setAnswer(next); setFailed(false); } },
      (error: unknown) => {
        if (!current) return;
        // The screen's own reads say when the sign-in is no longer an Admin's; a server that does not know this yet shows nothing.
        const kind = classifyOrganizationGroupError(error);
        refused.current(error);
        setAnswer(null);
        setFailed(kind !== 'denied' && kind !== 'unavailable');
      },
    );
    return () => { current = false; };
  }, [writer, organizationId, group.id, revision]);

  if (failed) {
    return (
      <Card>
        <Heading level={2} fitWords>{copy.title}</Heading>
        <Notice>{copy.failed}</Notice>
        <Button label={copy.retry} variant="secondary" onPress={() => { setFailed(false); setRevision((value) => value + 1); }} />
      </Card>
    );
  }
  if (!answer) return null;

  const editing = draft.shown ? draft.value.key : null;
  const locked = busy || draft.pending !== false;
  const own = (key: GroupSettingKey) => answer.defaults[key] !== undefined;
  const source = (key: GroupSettingKey) => {
    const above = answer.inheritedFrom[key];
    return own(key) ? copy.here : above ? copy.from(above) : copy.fromOrganization;
  };
  const labelOf = (key: 'forms' | 'templates', item: string): string => {
    const choice = (key === 'forms' ? answer.formChoices : answer.templateChoices).find((row) => row.key === item);
    return textInLanguage(language, choice?.labelEn, { es: choice?.labelEs }) || copy.setting[key];
  };
  // Only what the organization has now: a form it retired cannot be saved again, and a category it added belongs in the list.
  const offeredList = (key: 'forms' | 'templates', list: string[]) => list.filter((item) => answer.organization[key].includes(item));
  const offeredCategories = (list: GroupCategory[]) => {
    const now = answer.organization.workload;
    return [...list.filter((row) => now.some((item) => item.key === row.key)), ...now.filter((item) => !list.some((row) => row.key === item.key))];
  };
  // The server checks every setting of the group at once, so the ones that stay are brought up to date too.
  const { forms, templates, workload } = answer.defaults;
  const kept: Partial<GroupSettingValues> = {
    ...(forms ? { forms: offeredList('forms', forms) } : {}),
    ...(templates ? { templates: offeredList('templates', templates) } : {}),
    ...(workload ? { workload: offeredCategories(workload) } : {}),
  };
  // The open choices too: after a refused save the read brings the organization's newest list.
  const list = editing && editing !== 'workload' ? offeredList(editing, draft.value.list) : [];
  const categories = editing === 'workload' ? offeredCategories(draft.value.categories) : [];
  function open(key: GroupSettingKey) {
    if (!answer || locked) return;
    setOutcome(null);
    setProblem(null);
    draft.discard();
    if (key === 'workload') draft.set({ key, list: [], categories: answer.defaults.workload ?? answer.inherited.workload });
    else draft.set({ key, list: answer.defaults[key] ?? answer.inherited[key], categories: [] });
  }
  async function send(defaults: Partial<GroupSettingValues>): Promise<Failure | null> {
    if (!answer) return 'unconfirmed';
    try {
      await withReadDeadline(saveGroupSettings(writer, organizationId, group.id, defaults, answer.defaults));
      return null;
    } catch (error: unknown) {
      if (isStaleMove(error)) return 'changed';
      const kind = classifyOrganizationGroupError(error);
      return kind === 'denied' || kind === 'invalid' ? 'refused' : 'unconfirmed';
    }
  }
  async function run(work: () => Promise<{ done: boolean; text: string } | null>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setOutcome(null);
    try {
      const next = await work();
      if (next) setOutcome(next);
    } finally {
      running.current = false;
      setBusy(false);
      setRevision((value) => value + 1);
    }
  }
  function save() {
    if (!answer || !editing || locked) return;
    if (editing === 'workload') {
      const next = categories.some((category) => !validName(category.label)) ? 'nameNeeded' : categories.some((category) => category.visible) ? null : 'visibleNeeded';
      setProblem(next);
      if (next) return;
    }
    void run(async () => {
      const attempt = draft.begin();
      if (!attempt) return null;
      const failure = await send({ ...kept, ...(editing === 'workload' ? { workload: categories } : { [editing]: list }) });
      // The same save again answers the same and changes nothing, so a lost answer is simply tried again.
      attempt.settle(failure ? { failed: failure } : 'done');
      return failure ? null : { done: true, text: copy.saved(copy.setting[editing], group.path), spoken: copy.saved(copy.setting[editing], t('this group')) };
    });
  }
  function inherit(key: GroupSettingKey) {
    if (!answer || locked) return;
    const defaults = { ...kept };
    delete defaults[key];
    void run(async () => {
      const failure = await send(defaults);
      return failure ? { done: false, text: copy.failure[failure] } : { done: true, text: copy.cleared(copy.setting[key], group.path), spoken: copy.cleared(copy.setting[key], t('this group')) };
    });
  }

  const failure = failureOf(draft.failed);
  const unchanged = editing !== null && own(editing)
    && JSON.stringify(editing === 'workload' ? categories : list) === JSON.stringify(answer.defaults[editing]);
  const change = (key: string, patch: Partial<GroupCategory>) => {
    setProblem(null);
    draft.set((value) => ({ ...value, categories: offeredCategories(value.categories).map((row) => row.key === key ? { ...row, ...patch } : row) }));
  };
  const messages = problem || failure ? (
    <>
      {problem ? <Notice>{copy[problem]}</Notice> : null}
      {failure ? <Notice>{copy.failure[failure]}</Notice> : null}
    </>
  ) : null;

  return (
    <Card>
      <Heading level={2} fitWords>{copy.title}</Heading>
      <Body muted>{copy.note}</Body>
      {draft.readFailure ? <SavedWorkWaiting failure={draft.readFailure} /> : null}
      {outcome ? (
        <View ref={answerLine} collapsable={false}>
          {outcome.done ? <Body fitWords>{outcome.text}</Body> : <Notice>{outcome.text}</Notice>}
        </View>
      ) : null}
      {KEYS.map((key) => (
        <View key={key} style={styles.setting}>
          <Heading level={3} fitWords>{copy.setting[key]}</Heading>
          <Body muted fitWords>{source(key)}</Body>
          {editing !== key ? (
            <ButtonRow>
              <Button label={copy.change} accessibilityLabel={copy.changeOne(copy.setting[key])} variant="secondary" disabled={locked || !draft.shown} disabledReason={copy.wait} onPress={() => open(key)} />
              {own(key) ? <Button label={copy.inherit} accessibilityLabel={copy.inheritOne(copy.setting[key])} variant="quiet" fitWords disabled={locked} disabledReason={copy.wait} onPress={() => inherit(key)} /> : null}
            </ButtonRow>
          ) : (
            <View {...reveal.block} style={styles.setting}>
              <Body>{copy.choose}</Body>
              {key === 'workload' ? categories.map((category, index, rows) => {
                const label = workloadFieldLabel(category, language);
                return (
                  <View key={category.key} style={styles.setting}>
                    <TextInput
                      {...reveal.fieldFor(category.key)}
                      accessibilityLabel={copy.categoryName(label)}
                      value={label}
                      maxLength={CATEGORY_NAME_LIMIT}
                      editable={!locked}
                      keyboardAppearance={theme.appearance}
                      selectionColor={theme.primary}
                      onChangeText={(text) => change(category.key, { label: text })}
                      style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]}
                    />
                    <Button fitWords keepPill label={`${label}: ${category.visible ? copy.on : copy.off}`} selected={category.visible} variant="secondary" disabled={locked} disabledReason={copy.wait} onPress={() => change(category.key, { visible: !category.visible })} />
                    {index > 0 ? (
                      <Button label={copy.up(label)} fitWords variant="quiet" disabled={locked} disabledReason={copy.wait} onPress={() => {
                        const next = [...rows];
                        next.splice(index - 1, 2, category, rows[index - 1]!);
                        draft.set({ categories: next });
                      }} />
                    ) : null}
                  </View>
                );
              }) : answer.organization[key].map((item) => {
                const selected = list.includes(item);
                return (
                  <Button key={item} fitWords keepPill label={`${labelOf(key, item)}: ${selected ? copy.on : copy.off}`} selected={selected} variant="secondary" disabled={locked} disabledReason={copy.wait}
                    onPress={() => draft.set((value) => ({ ...value, list: answer.organization[key].filter((row) => row === item ? !selected : value.list.includes(row)) }))} />
                );
              })}
              {reveal.docked ? null : messages}
              <ActionsWithDock reveal={reveal} notice={messages} style={styles.setting}>
                <Button label={copy.save} busy={busy} disabled={locked || unchanged} disabledReason={locked ? copy.wait : copy.unchanged} onPress={save} />
                <Button label={copy.cancel} variant="secondary" disabled={locked} disabledReason={copy.wait} onPress={() => { setProblem(null); draft.discard(); }} />
              </ActionsWithDock>
            </View>
          )}
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  setting: { gap: spacing.xs, paddingVertical: spacing.xs },
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 16 },
});
