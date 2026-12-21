// File generated from our OpenAPI spec by Pristine SDK. See CONTRIBUTING.md for details.

import { IsaacusError } from '../../core/error';

/**
 * How a parameter is written: its OpenAPI style, or `json` where its `content` is JSON, whether it explodes, and whether it keeps reserved characters.
 */
export type Style = readonly [style: string, explode: boolean, reserved: boolean];

/**
 * Percent-encodes text as RFC 3986 and RFC 6570 ask: every character but letters, digits, and `-._~`, or, where `reserved`, keeping the reserved characters a query may hold and percent-encoded triples. `[`, `]`, and `#` cannot be in a query, and `&`, `=`, and `+` mean something in one, so they are encoded even then.
 */
export function encodeQueryText(text: string, reserved = false): string {
  const encoded = encodeURIComponent(text).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  if (!reserved) {
    return encoded;
  }
  return encoded
    .replace(/%(3A|2F|3F|40|21|24|27|28|29|2A|2C|3B)/g, (_, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    )
    .replace(/%25([0-9A-Fa-f]{2})/g, '%$1');
}

/**
 * A query parameter written in an OpenAPI style, as `name=value` pairs that are percent-encoded already.
 */
export class StyledQuery {
  constructor(readonly pairs: string[]) {}
}

function styledText(name: string, value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return String(value);
  }
  throw new IsaacusError(
    `The parameter ${name} has a list or object inside a list or object, which its style cannot serialize.`,
  );
}

const DELIMITERS: Record<string, string> = { form: ',', spaceDelimited: '%20', pipeDelimited: '%7C' };

/**
 * Returns a parameter as the `name=value` pairs OpenAPI's style writes it in, each percent-encoded.
 *
 * An array is a pair for each item where it explodes, else one pair whose value joins the items with the style's delimiter. An object is a pair for each property where it explodes, named after the property, else one pair joining each property's name and value. `deepObject` names each property `name[property]`, and `json` sends the value as JSON. `null` is a pair with an empty value in the `form` style, and is left out in the others, which cannot write it.
 */
export function styledPairs(name: string, value: unknown, [style, explode, reserved]: Style): string[] {
  const key = encodeQueryText(name);
  const text = (item: unknown) => encodeQueryText(styledText(name, item), reserved);

  if (value === undefined) {
    return [];
  }
  if (value === null) {
    return style === 'form' ? [`${key}=`] : [];
  }
  if (style === 'json') {
    return [`${key}=${encodeQueryText(JSON.stringify(value), reserved)}`];
  }
  if (Array.isArray(value)) {
    const items = value.filter((item) => item !== null && item !== undefined).map(text);
    if (explode || style === 'deepObject') {
      return items.map((item) => `${key}=${item}`);
    }
    return items.length ? [`${key}=${items.join(DELIMITERS[style] ?? ',')}`] : [];
  }
  if (typeof value === 'object' && !(value instanceof Date)) {
    const entries = Object.entries(value as Record<string, unknown>).filter(
      ([, each]) => each !== null && each !== undefined,
    );
    if (style === 'deepObject') {
      return entries.flatMap(([property, each]) =>
        styledPairs(`${name}[${property}]`, each, ['deepObject', true, reserved]),
      );
    }
    if (explode) {
      return entries.map(([property, each]) => `${encodeQueryText(property)}=${text(each)}`);
    }
    const parts = entries.flatMap(([property, each]) => [encodeQueryText(property, reserved), text(each)]);
    return parts.length ? [`${key}=${parts.join(DELIMITERS[style] ?? ',')}`] : [];
  }
  return [`${key}=${text(value)}`];
}

/**
 * Returns a query whose parameters named in `styles` are written in their OpenAPI style.
 */
export function styleQuery<Query extends object>(
  query: Query | null | undefined,
  styles: Record<string, Style>,
): Query | null | undefined {
  if (query === null || query === undefined) {
    return query;
  }
  return Object.fromEntries(
    Object.entries(query).map(([key, value]) => {
      const style = Object.prototype.hasOwnProperty.call(styles, key) ? styles[key] : undefined;
      return [key, style && value !== undefined ? new StyledQuery(styledPairs(key, value, style)) : value];
    }),
  ) as Query;
}

/**
 * Returns a form body as `application/x-www-form-urlencoded`. A property its encoding gives a style is written in that style, as a query parameter is. Any other is written by its content type, percent-encoded as RFC 1866 asks, with a space as `+`: each item of an array separately, an object or a value whose encoding is JSON as JSON, and anything else as text. `null` is an empty value, or `null` where the encoding is JSON, and inside an array is left out.
 */
export function formText(body: object | null | undefined, encodings: Record<string, Style> = {}): string {
  const plus = (text: string) => encodeQueryText(text).replace(/%20/g, '+');
  const pairs: string[] = [];
  const add = (name: string, value: unknown, json: boolean, top: boolean): void => {
    if (value === undefined || (value === null && !top)) return;
    if (Array.isArray(value)) {
      for (const item of value) add(name, item, json, false);
      return;
    }
    const object = value !== null && typeof value === 'object' && !(value instanceof Date);
    pairs.push(`${plus(name)}=${plus(json || object ? JSON.stringify(value) : styledText(name, value))}`);
  };

  for (const [name, value] of Object.entries(body ?? {})) {
    const encoding = Object.prototype.hasOwnProperty.call(encodings, name) ? encodings[name] : undefined;
    if (encoding && encoding[0] !== 'json' && encoding[0] !== 'text') {
      pairs.push(...styledPairs(name, value, encoding));
    } else {
      add(name, value, encoding?.[0] === 'json', true);
    }
  }
  return pairs.join('&');
}

/**
 * Returns the `Cookie` header of the cookie parameters given, each written in OpenAPI's `form` style, or as JSON, and joined by `; `, or `undefined` where none is given.
 */
export function cookieText(
  cookies: Record<string, unknown>,
  styles: Record<string, Style>,
): string | undefined {
  const pairs = Object.entries(cookies).flatMap(([name, value]) =>
    value === null || value === undefined ?
      []
    : styledPairs(
        name,
        value,
        Object.prototype.hasOwnProperty.call(styles, name) ? styles[name]! : ['form', true, false],
      ),
  );
  return pairs.length ? pairs.join('; ') : undefined;
}

/**
 * Basic re-implementation of `qs.stringify` for primitive types.
 */
export function stringifyQuery(query: object | Record<string, unknown>) {
  return Object.entries(query)
    .filter(([_, value]) => typeof value !== 'undefined')
    .map(([key, value]) => {
      if (value instanceof StyledQuery) {
        return value.pairs.join('&');
      }
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        return `${encodeQueryText(key)}=${encodeQueryText(String(value))}`;
      }
      if (value === null) {
        return `${encodeQueryText(key)}=`;
      }
      throw new IsaacusError(
        `Cannot stringify type ${typeof value}; Expected string, number, boolean, or null. If you need to pass nested query parameters, you can manually encode them, e.g. { query: { 'foo[key1]': value1, 'foo[key2]': value2 } }, and please open a GitHub issue requesting better support for your use case.`,
      );
    })
    .filter((pair) => pair !== '')
    .join('&');
}
