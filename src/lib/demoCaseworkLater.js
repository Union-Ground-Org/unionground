import { withLoadDeadline } from "./loadDeadline.js";
import { nothingSent } from "./versionedRpc.js";

/**
 * createDemoCaseworkApi of demoCaseworkApi.js, before it is loaded. Nobody carries the
 * demo's case tools in the file every page starts with: they load with the first question
 * a demo page asks. Questions asked meanwhile wait for the one load and are answered in
 * their order. When it fails or hangs, the question fails as one that sent nothing, so a
 * page says that nothing was saved, and the next question loads again.
 *
 * The tools stand here one by one, so that the check of database reads can follow each
 * call. tests/demo-case-tools-later.test.jsx holds them against the tools there are.
 *
 * @param {() => Promise<any>} loadDesk
 * @param {{ lang?: string | (() => string), coordinator?: boolean }} [options]
 * @param {() => Promise<typeof import("./demoCaseworkApi.js")>} [load]
 * @returns {Record<string, (...given: any[]) => Promise<any>>}
 */
export function createDemoCaseworkApi(loadDesk, options, load = () => import("./demoCaseworkApi.js")) {
  /** @type {Promise<any> | null} */
  let tools = null;
  const open = () => {
    tools ??= withLoadDeadline(load).then((module) => module.createDemoCaseworkApi(loadDesk, options), (cause) => {
      tools = null;
      throw nothingSent(new Error("the demo's case tools did not load", { cause }));
    });
    return tools;
  };
  return {
    loadCaseworkCase: async (...given) => (await open()).loadCaseworkCase(...given),
    createCaseDeadline: async (...given) => (await open()).createCaseDeadline(...given),
    requestDeadlineExtension: async (...given) => (await open()).requestDeadlineExtension(...given),
    decideDeadlineExtension: async (...given) => (await open()).decideDeadlineExtension(...given),
    createCaseAlert: async (...given) => (await open()).createCaseAlert(...given),
    acknowledgeCaseAlert: async (...given) => (await open()).acknowledgeCaseAlert(...given),
    acknowledgeAlert: async (...given) => (await open()).acknowledgeAlert(...given),
    bulkUpdateCases: async (...given) => (await open()).bulkUpdateCases(...given),
    scoreCase: async (...given) => (await open()).scoreCase(...given),
    setCaseRestriction: async (...given) => (await open()).setCaseRestriction(...given),
    createCaseReminder: async (...given) => (await open()).createCaseReminder(...given),
    setReminderStatus: async (...given) => (await open()).setReminderStatus(...given),
    logManagementBehavior: async (...given) => (await open()).logManagementBehavior(...given),
    addManagementAddendum: async (...given) => (await open()).addManagementAddendum(...given),
    linkCases: async (...given) => (await open()).linkCases(...given),
  };
}
