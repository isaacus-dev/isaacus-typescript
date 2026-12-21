// File generated from our OpenAPI spec by Pristine SDK. See CONTRIBUTING.md for details.

import type { FinalRequestOptions } from './request-options';
import { type Isaacus } from '../client';
import { formatRequestDetails, loggerFor } from './utils/log';
import { APIResponseValidationError } from '../core/error';

export type APIResponseProps = {
  response: Response;
  options: FinalRequestOptions;
  controller: AbortController;
  requestLogID: string;
  retryOfRequestLogID: string | undefined;
  startTime: number;
};

export async function defaultParseResponse<T>(client: Isaacus, props: APIResponseProps): Promise<T> {
  const { response, requestLogID, retryOfRequestLogID, startTime } = props;
  const body = await (async () => {
    // A 204 or 205 response has no content, as RFC 9110 has it, and fetch refuses to read the body of either.
    if (response.status === 204 || response.status === 205) {
      return null as T;
    }

    // A method that declares no body, or none for this status, returns no value, whatever body the response has, which is cancelled rather than read; cancelling a body whose stream failed is refused, which is of no matter.
    if (props.options.__emptyResponse || props.options.__emptyStatuses?.includes(response.status)) {
      await response.body?.cancel().catch(() => {});
      return null as T;
    }

    // A binary response is returned unread, so the body that its method declares is checked for on a copy, which is read only until its first bytes.
    if (props.options.__binaryResponse) {
      const reader = response.clone().body?.getReader();
      let empty = true;

      while (reader && empty) {
        const { done, value } = await reader.read();

        if (done) {
          break;
        }

        empty = !value?.length;
      }

      // NOTE(gotcha): The copy stops taking the body's bytes once cancelled, but its promise is settled only once the response is read too, so it is not awaited.
      void reader?.cancel();

      if (empty) {
        throw new APIResponseValidationError(
          response.status,
          undefined,
          'Expected a response body, as the API declares one, but received none.',
          response.headers,
        );
      }

      return response as unknown as T;
    }

    const contentType = response.headers.get('content-type');
    const mediaType = contentType?.split(';')[0]?.trim();
    // A JSON subtype is `json`, `x-json`, or one ending in `+json`. A type of one JSON value a line, such as `application/x-ndjson`, is not JSON.
    const subtype = mediaType?.toLowerCase().split('/').pop();
    const isJSON = subtype === 'json' || subtype === 'x-json' || !!subtype?.endsWith('+json');
    const text = await response.text();

    if (text) {
      return (isJSON ? JSON.parse(text) : text) as T;
    }

    // An empty body is the empty text of a method that returns text. Any other method declares a body, so an empty one is an error although the request succeeded.
    if (props.options.__textResponse) {
      return text as unknown as T;
    }

    throw new APIResponseValidationError(
      response.status,
      undefined,
      'Expected a response body, as the API declares one, but received none.',
      response.headers,
    );
  })();
  loggerFor(client).debug(
    `[${requestLogID}] response parsed`,
    formatRequestDetails({
      retryOfRequestLogID,
      url: response.url,
      status: response.status,
      body,
      durationMs: Date.now() - startTime,
    }),
  );
  return body;
}
