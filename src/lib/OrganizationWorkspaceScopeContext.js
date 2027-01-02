import { createContext } from "react";

// The shell supplies the grants for this organization and the worn hat.
// Standalone components and the offline fixture demo have no live scope.
export const OrganizationWorkspaceScopeContext = createContext(null);
