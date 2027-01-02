// #15838: Open alert leads to that alert in Member support, not to the top of
// the page. The alert's id travels in the route's one `source` word.
const PREFIX = 'steward-alert-';

export function stewardAlertHref(alertId: string): string {
  return `/feature/member-support?source=${PREFIX}${encodeURIComponent(alertId)}`;
}

export function stewardAlertFromSource(source: string | undefined): string | undefined {
  return source?.startsWith(PREFIX) ? source.slice(PREFIX.length) : undefined;
}
