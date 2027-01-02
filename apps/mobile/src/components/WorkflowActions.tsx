import { useIsFocused, useRouter } from 'expo-router';
import { useRef, useState, useSyncExternalStore, type ComponentProps } from 'react';
import { View } from 'react-native';
import { ConnectedRecordActions } from './ConnectedRecordActions';
import { TaskQuickAdd } from './TaskQuickAddSheet';
import { useChapterTaskTools } from '../lib/chapterTaskAccess';
import { nativeTaskRoute, nativeWorkflowRoute } from '../lib/connectedWorkflowRoutes';
import type { MessageTaskSource } from '../services/taskQuickAdd';
import { NativeMessageActions, type MessageLinkedTask, type MessageTaskAction } from './NativeMessageActions';
import { connectedStaffAccess, connectedWorkflowApi, type ConnectedSourceKind } from '../lib/connectedWorkflows';
import { canOpenFeature, isFeatureKey } from '../lib/featureCatalog';
import { useApp } from '../state/AppProvider';
import { resumeDraftReadsConfirmed, resumeDraftReadsFailed, subscribeResumeDrafts, useResumeDraftKey, type ResumeDraftReadFailure } from '../lib/resumeDraftHolder';
import { minimumTouchTarget } from '../theme/tokens';

function workflowRouteOpens(
  route: string,
  mode: string,
  chapterRoles: readonly string[] = [],
  organizationRoles: readonly string[] = [],
): boolean {
  // A task's own screen (#13580) opens for the roles that may open Chapter
  // tasks, as a conversation's task card does; anyone else gets the sheet's
  // task form, as before.
  const feature = /^\/feature\/([^?]+)/.exec(route)?.[1] ?? (/^\/task\//.test(route) ? 'tasks' : undefined);
  return !feature || (isFeatureKey(feature) && canOpenFeature(mode, feature, chapterRoles, organizationRoles));
}

export function WorkflowActions({ kind, id, recordTitle, eventSchedule, visible, onVisibleChange, onShown, onTaskChanged }: { kind: ConnectedSourceKind; id: string; recordTitle?: string; eventSchedule?: ComponentProps<typeof ConnectedRecordActions>['eventSchedule']; visible?: boolean; onVisibleChange?: (value: boolean) => void; onShown?: () => void; onTaskChanged?: () => void }) {
  const router = useRouter();
  const focused = useIsFocused();
  const app = useApp();
  const resumeKey = useResumeDraftKey(app, 'workflow', `${kind}:${id}`);
  const sendKey = useResumeDraftKey(app, 'workflowSend', `${kind}:${id}`);
  const reminderKey = useResumeDraftKey(app, 'workflowReminder', `${kind}:${id}`);
  const reminderSendKey = useResumeDraftKey(app, 'workflowReminderSend', `${kind}:${id}`);
  const contactKey = useResumeDraftKey(app, 'workflowContact', `${kind}:${id}`);
  const contactSendKey = useResumeDraftKey(app, 'workflowContactSend', `${kind}:${id}`);
  const readsFailed = useSyncExternalStore(subscribeResumeDrafts, resumeDraftReadsFailed, (): ResumeDraftReadFailure => false);
  const { mode, session, dashboard, organizationID, authorizedRoles, chapterRoles, organizationRoles, previewHat } = app;
  if (mode !== 'authenticated' || !session || !dashboard) return null;
  if (!resumeDraftReadsConfirmed(app)) {
    // #12797 (android-steward-331): the actions row keeps its height while the
    // signed-in reads finish, so every event or task card does not grow and
    // push the list down a moment after it paints. Nothing is offered yet.
    return visible === undefined && !readsFailed
      ? <View testID="workflow-actions-placeholder" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ minHeight: minimumTouchTarget }} />
      : null;
  }
  const scope = JSON.stringify([session.user.id, organizationID, dashboard.member.chapterID, authorizedRoles, previewHat]);
  // A feature route opens only when the worn role may open that feature; the
  // sheet asks first (#9080) so it can offer another way instead of failing.
  const routeOpens = (route: string) => workflowRouteOpens(route, mode, chapterRoles, organizationRoles);
  return <ConnectedRecordActions
    key={`${resumeKey?.id ?? scope}:${kind}:${id}`}
    scopeKey={scope}
    resumeKey={resumeKey}
    sendKey={sendKey}
    reminderKey={reminderKey}
    reminderSendKey={reminderSendKey}
    contactKey={contactKey}
    contactSendKey={contactSendKey}
    visible={visible}
    onVisibleChange={onVisibleChange}
    onShown={onShown}
    inUse={focused}
    onTaskChanged={onTaskChanged}
    renderTrigger={visible === undefined}
    reference={{ kind, id, organizationId: organizationID, chapterId: dashboard.member.chapterID }}
    recordTitle={recordTitle}
    eventSchedule={eventSchedule}
    staffAccess={connectedStaffAccess({ mode, authorizedRoles, previewHat })}
    language={dashboard.member.language === 'es' ? 'es' : 'en'}
    canNavigate={routeOpens}
    onNavigate={(route) => {
      if (!routeOpens(route)) throw new Error('Destination unavailable');
      router.push(route as never);
    }}
  />;
}

export function WorkflowMessageActions({ onSheetClose, ...props }: ComponentProps<typeof NativeMessageActions> & {
  /**
   * #13649: told when the sheet closes and when a task is made or saved in it
   * (ledger 1484 (c)), so a save that lands after the sheet closed still shows.
   */
  onSheetClose?: () => void;
  withConnectedActions?: boolean;
}) {
  const app = useApp();
  const scope = JSON.stringify([app.session?.user.id, app.organizationID, app.dashboard?.member.chapterID, app.authorizedRoles, app.sessionRestricted, app.locked, app.privacyCovered, props.sourceKind, props.messageID]);
  return <ScopedMessageActions key={scope} {...props} onSheetClose={onSheetClose} />;
}

function ScopedMessageActions({ onSheetClose, withConnectedActions = true, ...props }: ComponentProps<typeof NativeMessageActions> & { onSheetClose?: () => void; withConnectedActions?: boolean }) {
  const router = useRouter();
  const focused = useIsFocused();
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const app = useApp();
  const { canCreate } = useChapterTaskTools();
  const chapter = app.dashboard?.member.chapterID;
  const source: MessageTaskSource | undefined = canCreate && chapter && app.organizationID && !app.locked && !app.privacyCovered
    ? { kind: props.sourceKind === 'private' ? 'private_message' : 'channel_post', id: props.messageID, chapterId: chapter, organizationId: app.organizationID } : undefined;
  const readTaskAction = async (): Promise<MessageTaskAction | null> => {
    if (!source) return null;
    const context = await connectedWorkflowApi(app.session)?.context(source);
    if (!context?.available) return null;
    if (context.linkedTask) return { mode: 'open', linkedTask: context.linkedTask };
    return context.canCreateTask ? { mode: 'create' } : null;
  };
  const openLinkedTask = (linkedTask: MessageLinkedTask) => {
    if (!focusedRef.current) return;
    const route = nativeWorkflowRoute(linkedTask.href) ?? nativeTaskRoute(linkedTask.id);
    if (route && workflowRouteOpens(route, app.mode, app.chapterRoles, app.organizationRoles)) {
      router.push(route as never);
      return;
    }
    if (withConnectedActions) setOpen(true);
  };
  const messageTrigger = useRef<View>(null);
  const [taskRequest, setTaskRequest] = useState(0);
  const [confirmedLinkedTask, setConfirmedLinkedTask] = useState<MessageLinkedTask | null>(null);
  const [open, setOpen] = useState(false);
  // Tooling ledger 1445: a reminder set or cleared in the sheet is read back
  // into the message's state when the sheet closes, so its bell follows.
  const [closed, setClosed] = useState(0);
  return <>
    <NativeMessageActions
      {...props}
      focused={focused}
      confirmedLinkedTask={confirmedLinkedTask}
      triggerRef={messageTrigger}
      stateRevision={closed}
      readTaskAction={source ? readTaskAction : undefined}
      onMakeTask={source ? () => { if (focusedRef.current) setTaskRequest((value) => value + 1); } : undefined}
      onOpenLinkedTask={source ? openLinkedTask : undefined}
      onConnectedActions={withConnectedActions ? () => { if (focusedRef.current) setOpen(true); } : undefined}
    />
    {taskRequest > 0 && source ? (
      <TaskQuickAdd
        key={taskRequest}
        source={source}
        requested
        returnFocusRef={messageTrigger}
        onDismiss={() => setTaskRequest(0)}
        onOpenTask={openLinkedTask}
        onCreated={(result) => {
          setConfirmedLinkedTask({ id: result.task.id, title: result.task.title });
          setClosed((value) => value + 1);
          onSheetClose?.();
        }}
      />
    ) : null}
    {withConnectedActions ? <WorkflowActions kind={props.sourceKind === 'private' ? 'private_message' : 'channel_post'} id={props.messageID} visible={open}
      onVisibleChange={(visible) => { setOpen(visible); if (!visible) { setClosed((value) => value + 1); onSheetClose?.(); } }}
      onTaskChanged={onSheetClose} /> : null}
  </>;
}
