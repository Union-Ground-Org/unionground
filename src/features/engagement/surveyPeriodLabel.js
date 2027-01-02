const QUARTER_KEY = /^(\d{4})-Q([1-4])$/;

export function surveyPeriodLabel(periodKey, t) {
  const match = typeof periodKey === "string" ? QUARTER_KEY.exec(periodKey) : null;
  return match ? t(`engagement.quarter.${match[2]}`, { year: match[1] }) : "";
}
