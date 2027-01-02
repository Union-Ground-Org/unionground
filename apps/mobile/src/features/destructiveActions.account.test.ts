import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// UX-UNIONGROUND-AUDIT-APPS-DESTRUCTIVE-NOT-MARKED-20261207 (#12821): which
// controls take the one destructive style. The style itself is read from the
// rendered Button (components/buttonDestructive.screen.test.tsx) and the
// sessions order from the rendered card (NativeSessionsCard.test.ts); the
// screen checks below only pin each screen's wiring, and they tolerate any
// formatting or prop order inside the Button element (#12950).
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const ui = read('../components/ui.tsx');

// The Button element whose label expression is `label` (any props, any line breaks).
function buttonWith(source: string, label: string): string {
  const at = source.indexOf(label);
  expect(at, label).toBeGreaterThan(-1);
  const start = source.lastIndexOf('<Button', at);
  const end = source.indexOf('/>', at);
  expect(start, `${label} sits in a Button`).toBeGreaterThan(-1);
  return source.slice(start, end);
}

describe('the destructive button style', () => {
  it('is quiet but marked: card fill, destructive words and a destructive edge', () => {
    // #12851 retired the Compass fill and added the quiet minor action.
    expect(ui).toContain("variant?: 'primary' | 'secondary' | 'quiet' | 'danger' | 'destructive';");
    expect(ui).toContain("? { background: theme.card, foreground: theme.destructive }");
    expect(ui).toContain('!disabled && destructive ? { borderWidth: 1, borderColor: theme.destructive } : null,');
  });

  // #12816: a disabled button of any variant is an empty dashed outline, not a
  // filled slab that reads as an enabled button of another colour.
  it('draws every disabled button as the same empty dashed outline with the quiet label', () => {
    expect(ui).toContain("? { backgroundColor: theme.card, borderWidth: 1, borderStyle: 'dashed', borderColor: theme.quietForeground }");
    // Off the signed-out screens; there button system B's disabled label
    // applies. #13874: in the signed-in System B areas a busy action keeps its
    // label colour (`blocked`).
    expect(ui).toContain('const labelColor = blocked ? (systemBSet ? systemBSet.disabled.label : theme.quietForeground) : colors.foreground;');
    expect(ui).toContain('{ color: labelColor }');
    expect(ui).not.toContain('backgroundColor: disabled ? theme.muted');
  });
});

describe('Account', () => {
  const deletion = read('./NativeAccountDeletion.tsx');

  it('marks Delete my account destructive and keeps the filled style for its final confirmation', () => {
    expect(buttonWith(deletion, 't("Delete my account")')).toMatch(/variant="destructive"/u);
    expect(buttonWith(deletion, "t('Permanently delete my account')")).toMatch(/variant="danger"/u);
  });
});

describe('Memberships (android-admin-014)', () => {
  const memberships = read('./ChapterMembershipsScreen.tsx');

  it('marks Revoke membership and Remove role destructive, and leaves the grants as the main actions', () => {
    expect(buttonWith(memberships, 'label={copy.revokeMembership}')).toMatch(/variant="destructive"/u);
    expect(buttonWith(memberships, 'copy.working : copy.revokeRole}')).toMatch(/variant="destructive"/u);
    expect(buttonWith(memberships, 'copy.working : copy.grantMembership}')).not.toMatch(/variant=/u);
    expect(buttonWith(memberships, 'copy.working : copy.grantRole}')).not.toMatch(/variant=/u);
  });

  it('still asks before either removal acts', () => {
    // Revoking a membership opens the screen's own confirmation, whose button keeps the filled style.
    expect(buttonWith(memberships, 'copy.working : copy.confirmRevoke}')).toMatch(/variant="danger"/u);
    // Removing a role asks in the app's own sheet, whose button keeps the filled style: a system alert would read the name aloud.
    expect(memberships).toMatch(/title: action, danger: !granting, confirm: action, cancel: copy\.cancel, run,/u);
    expect(buttonWith(read('../components/ConfirmSheet.tsx'), 'label={shown.confirm}')).toMatch(/variant=\{shown\.danger \? 'danger' : 'primary'\}/u);
    expect(memberships).not.toContain('Alert.alert(');
  });
});

describe('Campaigns (android-vp-034, android-advisor-329)', () => {
  const campaigns = read('./LiveFeatureScreens.tsx');

  it('marks Close on a live vote or pulse destructive, unlike the reversible Archive draft', () => {
    expect(buttonWith(campaigns, "label={t(rowBusy ? 'Working…' : 'Close')}")).toMatch(/variant="destructive"/u);
    expect(buttonWith(campaigns, "label={t('Archive draft')}")).toMatch(/variant="secondary"/u);
  });

  it('still asks before Close acts, in the system alert\'s destructive style', () => {
    expect(campaigns).toContain("close: { title: 'Close campaign?'");
    expect(campaigns).toContain("style: action === 'publish' ? 'default' : 'destructive'");
  });
});

describe('Invitations (android-admin-241, android-vp-254)', () => {
  const invitations = read('./ChapterInvitationsScreen.tsx');

  it('marks Revoke destructive and keeps Resend the plain action beside it', () => {
    expect(buttonWith(invitations, "label={t('Revoke')}")).toMatch(/variant="destructive"/u);
    expect(buttonWith(invitations, "label={t('Resend')}")).toMatch(/variant="secondary"/u);
  });

  it('still asks before Revoke acts, using a controlled confirmation with the filled danger style (#14474)', () => {
    expect(invitations).toContain("t('Revoke this invitation?')");
    expect(buttonWith(invitations, "label={t('Revoke invitation')}")).toMatch(/variant="danger"/u);
    expect(invitations).not.toContain('Alert.alert(');
  });
});

describe('Peer conversation (android-advisor-114, android-vp-326)', () => {
  const peer = read('../../app/peer-conversation/[id].tsx');

  // #13576: Block and Unblock moved into the header's More
  // menu; Block keeps the destructive style there, Unblock stays plain.
  it('marks the Block entry destructive and keeps Unblock plain', () => {
    expect(peer).toContain("{ label: t('Block {name}', { name }), destructive: true,");
    expect(peer).toContain("return [{ label: t('Unblock'), run:");
    expect(read('../lib/moreMenu.ts')).toContain("style: choice.destructive ? 'destructive' : 'default'");
  });

  it('still asks before Block acts, with the filled style kept for that final step', () => {
    expect(buttonWith(peer, "label={t('Block')}")).toMatch(/variant="danger"/u);
    expect(peer).toContain("t('Block {name}? Neither of you will be able to send messages here, and they will see the conversation as closed.', { name })");
  });
});

// #12816 (ios-steward-299): once joined, Withdraw was the card's dark primary,
// styled like Join. It takes the destructive style and still confirms first.
describe('Collective actions', () => {
  const actions = read('./mi1/OrganizationIntelligenceScreens.tsx');
  it('draws Withdraw in the destructive style and keeps Join as the primary', () => {
    expect(actions).toContain("label={action.viewerParticipation ? t('Withdraw') : t('Join action')} variant={action.viewerParticipation ? 'destructive' : 'primary'}");
    expect(actions).toContain("{ text: t('Withdraw'), style: 'destructive', onPress: run }");
  });
});

// #12816: a selected choice is drawn as selected.
describe('the selected button style', () => {
  it('draws a selected button as the primary with a check that screen readers skip, and disabled still wins', () => {
    expect(ui).toContain("const look = selected === true ? 'primary' : variant;");
    expect(ui).toContain("const outlined = look === 'secondary';");
    expect(ui).toContain("const destructive = look === 'destructive';");
    expect(ui).toContain(': icon ?? (selected === true');
    expect(ui).toContain('<Text accessibilityElementsHidden importantForAccessibility="no"');
    expect(ui).toContain("style={[styles.buttonText, { color: labelColor }]}>✓</Text>");
    // Disabled is decided before the look, so a selected disabled button keeps the outline.
    expect(ui).toContain("disabled\n          ? { backgroundColor: theme.card, borderWidth: 1, borderStyle: 'dashed', borderColor: theme.quietForeground }");
  });
});
