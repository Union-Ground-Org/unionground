import { createContext, useContext } from "react";

export const EvidenceUploadPracticeContext = createContext(null);

export function useEvidenceUploadPractice() {
  return useContext(EvidenceUploadPracticeContext) !== null;
}
