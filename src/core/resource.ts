// File generated from our OpenAPI spec by Pristine SDK. See CONTRIBUTING.md for details.

import type { Isaacus } from '../client';

export abstract class APIResource {
  protected _client: Isaacus;

  constructor(client: Isaacus) {
    this._client = client;
  }
}
