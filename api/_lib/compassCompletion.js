import { buildCompassGatewayRequest, hasMeshProofHeaders, readProviderResponse } from "./compassAiGovernance.js";

// One governed call to Union Ground's own mesh. There is no third-party
// fallback (Dec 8, 2026: Compass runs only our own models): a failure
// at the network boundary, a failed minimization, authorization, JSON parse or
// response attestation all end the attempt, each with a bounded cause and no
// provider body.
export async function completeWithMesh({ messages, access, attestedDigest, buildRequest = buildCompassGatewayRequest }) {
  const request = buildRequest(messages, access);
  let response;
  try { response = await fetch(request.url, request.options); }
  catch (error) {
    const timeout = error?.name === "TimeoutError" || error?.name === "AbortError";
    throw Object.assign(new Error("provider transport unavailable"), {
      name: timeout ? "TimeoutError" : "Error",
      gatewayCause: timeout ? "gateway_timeout" : "gateway_error",
    });
  }
  if (!response.ok) {
    const status = Number(response.status);
    throw Object.assign(new Error("provider unavailable"), {
      gatewayResponse: response,
      gatewayCause: status === 402 ? "no_credits" : status === 401 || status === 403 ? "unauthorized" : "gateway_error",
    });
  }
  let completion;
  try { completion = await response.json(); }
  catch (error) {
    // A 200 with an unreadable body is a provider failure like any other:
    // bounded cause, no body, and the caller's outage alert still fires. A
    // body read that hits the request deadline keeps its timeout class.
    const timeout = error?.name === "TimeoutError" || error?.name === "AbortError";
    throw Object.assign(new Error("provider response unreadable"), {
      name: timeout ? "TimeoutError" : "Error",
      gatewayResponse: response,
      gatewayCause: timeout ? "gateway_timeout" : "gateway_error",
      metadataPresent: hasMeshProofHeaders(response.headers),
    });
  }
  const verdict = readProviderResponse(completion, response.headers, { provider: access.provider, attestedDigest });
  if (!verdict.ok) throw Object.assign(new Error("provider response refused"), {
    gatewayResponse: response, gatewayCause: verdict.cause, metadataPresent: hasMeshProofHeaders(response.headers),
  });
  return { content: verdict.content, completion, provider: access.provider };
}
