import "server-only";

/**
 * A request the server can't answer as asked (a bad parameter): thrown from a service, answered with
 * `status` and the message by `authed()` (src/server/http.ts). Its own module so services can throw it
 * without importing the route plumbing (next/server, next-auth), which the Lab CLI's bundle can't load.
 */
export class RequestError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
