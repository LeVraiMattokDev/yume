/** Error answered to a client as is: its code and message reach the caller. */
export class RpcError extends Error {
  constructor(
    readonly code: "bad_request" | "not_found" | "unauthorized" | "conflict" | "provider_error",
    message: string,
  ) {
    super(message);
  }
}
