import type { WhatMattersItem } from './whatMattersShared';

// Record #12808 (ios-steward-475, ios-coordinator-178, ios-advisor-098,
// ios-vp-175, android-steward-180, android-vp-104) and standards 2.8 ("Red
// means late or wrong and nothing else"): an overdue task wore the same gold
// stripe as a chapter announcement, so the most urgent card on Home looked
// like news. A Home card's stripe and icon now follow its meaning: late (an
// overdue task, a passed filing or ULP deadline) is danger; a deadline that is
// close or approaching is due; everything else keeps the calm brand stripe.
// The card's reason line still says the same thing in words.
export type WhatMattersTone = 'danger' | 'due' | 'calm';

// #13497: the ranker gives an upcoming assigned task urgency 'info'
// whatever its date, so the task's tone reads its days instead: overdue is
// danger, due today or tomorrow (the card's "Due today" / "Due tomorrow") is
// due, and a task further out stays calm.
export const TASK_DUE_SOON_DAYS = 1;

export function whatMattersTone(item: WhatMattersItem): WhatMattersTone {
  switch (item.kind) {
    case 'assigned_task':
      return item.days < 0 ? 'danger' : item.days <= TASK_DUE_SOON_DAYS ? 'due' : 'calm';
    case 'filing_deadline':
      return item.days < 0 ? 'danger' : 'due';
    default:
      return 'calm';
  }
}
