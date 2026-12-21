import { IsaacusError } from '../../core/error';

/**
 * Percent-encodes a path parameter for use in a URI path segment: every character but those RFC 3986 §3.3 allows
 * in a segment, the unreserved ones, the sub-delimiters, `:`, and `@`.
 */
export function encodeURIPath(str: string) {
  return str.replace(/[^A-Za-z0-9\-._~!$&'()*+,;=:@]+/g, encodeURIComponent);
}

/**
 * A path parameter written in an OpenAPI style, and percent-encoded already, which the `path` tag sends as it is.
 */
export class PathValue {
  constructor(readonly text: string) {}

  toString(): string {
    return this.text;
  }
}

/**
 * Returns a path parameter written in OpenAPI's `simple`, `label`, or `matrix` style, or as JSON for `json`, as
 * RFC 6570 expands it. An array joins its items, and an object its properties' names and values, with commas,
 * or, where it explodes, joins `name=value` pairs, and the label and matrix styles separate exploded items with
 * `.` and `;name=`.
 */
export function pathValue(name: string, value: unknown, style: string, explode: boolean): PathValue {
  if (style === 'json') {
    return new PathValue(encodeURIPath(JSON.stringify(value)));
  }
  const text = (item: unknown): string => {
    if (item !== null && typeof item === 'object' && !(item instanceof Date)) {
      throw new IsaacusError(
        `The path parameter ${name} has a list or object inside a list or object, which its style cannot serialize.`,
      );
    }
    return encodeURIPath(
      item == null ? ''
      : item instanceof Date ? item.toISOString()
      : String(item),
    );
  };
  const key = encodeURIPath(name);
  const prefix =
    style === 'label' ? '.'
    : style === 'matrix' ? ';'
    : '';
  if (Array.isArray(value)) {
    const items = value.filter((item) => item != null).map(text);
    if (style === 'matrix') {
      return new PathValue(
        explode ? items.map((item) => `;${key}=${item}`).join('') : `;${key}=${items.join(',')}`,
      );
    }
    return new PathValue(prefix + items.join(explode && style === 'label' ? '.' : ','));
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, each]) => each != null);
    if (explode) {
      const joiner =
        style === 'label' ? '.'
        : style === 'matrix' ? ';'
        : ',';
      return new PathValue(
        prefix + entries.map(([k, each]) => `${encodeURIPath(k)}=${text(each)}`).join(joiner),
      );
    }
    const joined = entries.flatMap(([k, each]) => [encodeURIPath(k), text(each)]).join(',');
    return new PathValue(style === 'matrix' ? `;${key}=${joined}` : prefix + joined);
  }
  if (style === 'matrix') {
    const written = text(value);
    return new PathValue(written ? `;${key}=${written}` : `;${key}`);
  }
  return new PathValue(prefix + text(value));
}

const EMPTY = /* @__PURE__ */ Object.freeze(/* @__PURE__ */ Object.create(null));

export const createPathTagFunction = (pathEncoder = encodeURIPath) =>
  function path(statics: readonly string[], ...params: readonly unknown[]): string {
    // If there are no params, no processing is needed.
    if (statics.length === 1) return statics[0]!;

    let postPath = false;
    const invalidSegments = [];
    const path = statics.reduce((previousValue, currentValue, index) => {
      if (/[?#]/.test(currentValue)) {
        postPath = true;
      }
      const value = params[index];
      let encoded =
        value instanceof PathValue ? value.text : (postPath ? encodeURIComponent : pathEncoder)('' + value);
      if (
        index !== params.length &&
        !(value instanceof PathValue) &&
        (value == null ||
          (typeof value === 'object' &&
            // handle values from other realms
            value.toString ===
              Object.getPrototypeOf(Object.getPrototypeOf((value as any).hasOwnProperty ?? EMPTY) ?? EMPTY)
                ?.toString))
      ) {
        encoded = value + '';
        invalidSegments.push({
          start: previousValue.length + currentValue.length,
          length: encoded.length,
          error: `Value of type ${Object.prototype.toString
            .call(value)
            .slice(8, -1)} is not a valid path parameter`,
        });
      }
      return previousValue + currentValue + (index === params.length ? '' : encoded);
    }, '');

    const pathOnly = path.split(/[?#]/, 1)[0]!;
    const invalidSegmentPattern = /(?<=^|\/)(?:\.|%2e){1,2}(?=\/|$)/gi;
    let match;

    // Find all invalid segments
    while ((match = invalidSegmentPattern.exec(pathOnly)) !== null) {
      invalidSegments.push({
        start: match.index,
        length: match[0].length,
        error: `Value "${match[0]}" can\'t be safely passed as a path parameter`,
      });
    }

    invalidSegments.sort((a, b) => a.start - b.start);

    if (invalidSegments.length > 0) {
      let lastEnd = 0;
      const underline = invalidSegments.reduce((acc, segment) => {
        const spaces = ' '.repeat(segment.start - lastEnd);
        const arrows = '^'.repeat(segment.length);
        lastEnd = segment.start + segment.length;
        return acc + spaces + arrows;
      }, '');

      throw new IsaacusError(
        `Path parameters result in path with invalid segments:\n${invalidSegments
          .map((e) => e.error)
          .join('\n')}\n${path}\n${underline}`,
      );
    }

    return path;
  };

/**
 * URI-encodes path params and ensures no unsafe /./ or /../ path segments are introduced.
 */
export const path = /* @__PURE__ */ createPathTagFunction(encodeURIPath);
