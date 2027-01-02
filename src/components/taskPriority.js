import { ArrowDown, ArrowUp, ChevronsDown, ChevronsUp, Minus } from "lucide-react";

export function taskPriorityIcon(priority, fern) {
  if (priority === "high") return fern ? ArrowUp : ChevronsUp;
  if (priority === "low") return fern ? ArrowDown : ChevronsDown;
  return Minus;
}

export function taskPriorityLabel(priority) {
  if (priority === "high") return "tasks.priorityHigh";
  if (priority === "low") return "tasks.priorityLow";
  return "tasks.priorityMedium";
}
