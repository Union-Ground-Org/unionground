import { Body, Button } from '../components/ui';
import { loadStaffCaseRestriction } from '../services/coordinatorCaseWrites';
import { CaseToolDisclosure, COORDINATOR_ONLY, useCaseTool, useStaffCaseScope, useStaffCaseWords, type StaffCasePanelProps } from './StaffCaseControls';

// (#15200): restricting a case, lifting a restriction,
// and granting or revoking explicit access are grievance coordinator actions. The case's
// steward sees whether the case is restricted and those controls disabled with
// the reason; the database refuses a steward with the same sentence.
export function StewardCaseAccessLimits(props: StaffCasePanelProps) {
  const w = useStaffCaseWords();
  const scope = useStaffCaseScope(props.caseID);
  return <CaseToolDisclosure key={scope} caseID={props.caseID} part="access" label={w('Restrictions and access grants', 'Restricciones y permisos de acceso')}>
    <Limits {...props} />
  </CaseToolDisclosure>;
}

function Limits({ caseID, onChanged, onRefresh }: StaffCasePanelProps) {
  const w = useStaffCaseWords();
  const tool = useCaseTool(caseID, loadStaffCaseRestriction, onChanged, onRefresh);
  const reason = w(COORDINATOR_ONLY.en, COORDINATOR_ONLY.es);
  const data = tool.data;
  return <>
    {data ? <>
      <Body>{data.restricted ? w('Restricted access', 'Acceso restringido') : w('Standard access', 'Acceso estándar')}</Body>
      {/* The reason is on screen once; a press on either control announces it. */}
      <Body muted>{reason}</Body>
      <Button fitWords label={data.restricted ? w('Remove restriction', 'Quitar restricción') : w('Restrict issue', 'Restringir asunto')}
        variant="secondary" disabled disabledReason={reason} disabledReasonInline={false} onPress={() => undefined} />
      {data.restricted ? <>
        <Button fitWords label={w('Grant access', 'Dar acceso')} variant="secondary" disabled disabledReason={reason} disabledReasonInline={false} onPress={() => undefined} />
        <Button fitWords label={w('Revoke access', 'Retirar acceso')} variant="secondary" disabled disabledReason={reason} disabledReasonInline={false} onPress={() => undefined} />
      </> : null}
    </> : !tool.practice && !tool.loaded && !tool.readFailed ? <Body muted>{w('Loading issue tools…', 'Cargando las herramientas del asunto…')}</Body> : null}
    {tool.feedback()}
  </>;
}
