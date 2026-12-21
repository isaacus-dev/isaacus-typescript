import { type RequestOptions } from './request-options';
import type { Fetch, FilePropertyBag } from './builtin-types';
import { buildHeaders } from './headers';
import { ReadableStreamFrom } from './shims';
import { type Style, styledPairs } from './utils/query';

export type BlobPart = string | ArrayBuffer | ArrayBufferView | Blob | DataView;
type FsReadStream = AsyncIterable<Uint8Array> & { path: string | { toString(): string } };

// https://github.com/oven-sh/bun/issues/5980
interface BunFile extends Blob {
  readonly name?: string | undefined;
}

export const checkFileSupport = () => {
  if (typeof File === 'undefined') {
    const { process } = globalThis as any;
    const isOldNode =
      typeof process?.versions?.node === 'string' && parseInt(process.versions.node.split('.')) < 20;
    throw new Error(
      '`File` is not defined as a global, which is required for file uploads.' +
        (isOldNode ?
          " Update to Node 20 LTS or newer, or set `globalThis.File` to `import('node:buffer').File`."
        : ''),
    );
  }
};

/**
 * Typically, this is a native "File" class.
 *
 * We provide the {@link toFile} utility to convert a variety of objects
 * into the File class.
 *
 * For convenience, you can also pass a fetch Response, or in Node,
 * the result of fs.createReadStream().
 */
export type Uploadable = File | Response | FsReadStream | BunFile;

/**
 * Construct a `File` instance. This is used to ensure a helpful error is thrown
 * for environments that don't define a global `File` yet.
 */
export function makeFile(
  fileBits: BlobPart[],
  fileName: string | undefined,
  options?: FilePropertyBag,
): File {
  checkFileSupport();
  return new File(fileBits as any, fileName ?? 'unknown_file', options);
}

export function getName(value: any): string | undefined {
  return (
    (
      (typeof value === 'object' &&
        value !== null &&
        (('name' in value && value.name && String(value.name)) ||
          ('url' in value && value.url && String(value.url)) ||
          ('filename' in value && value.filename && String(value.filename)) ||
          ('path' in value && value.path && String(value.path)))) ||
      ''
    )
      .split(/[\\/]/)
      .pop() || undefined
  );
}

export const isAsyncIterable = (value: any): value is AsyncIterable<any> =>
  value != null && typeof value === 'object' && typeof value[Symbol.asyncIterator] === 'function';

const readsWebBodies = /* @__PURE__ */ new WeakMap<Fetch, Promise<boolean>>();

/**
 * Returns a request body that `fetch` can send. A `fetch` such as `node-fetch` 2 cannot read a `Blob` or a `ReadableStream`: it fails on the first and sends the text `[object ReadableStream]` for the second. For such a `fetch`, these bodies are read into bytes. A `fetch` is judged by the `Response` class it exposes, if it exposes one, and the standard `fetch` exposes none.
 */
export async function sendableBody(fetch: Fetch, body: unknown): Promise<unknown> {
  const web =
    (typeof Blob !== 'undefined' && body instanceof Blob) ||
    (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream);
  const FetchResponse: (new (body: unknown) => Response) | undefined = (fetch as any).Response;
  if (!web || typeof FetchResponse !== 'function') return body;

  let reads = readsWebBodies.get(fetch);
  if (!reads) {
    reads = (async () => {
      try {
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('x'));
            controller.close();
          },
        });
        const texts = await Promise.all([
          new FetchResponse(new Blob(['x'])).text(),
          new FetchResponse(stream).text(),
        ]);
        return texts.every((text) => text === 'x');
      } catch {
        // A `fetch` whose `Response` cannot be tried is given the body as it is.
        return true;
      }
    })();
    readsWebBodies.set(fetch, reads);
  }

  return (await reads) ? body : (
      new Uint8Array(await new Response(body as Blob | ReadableStream).arrayBuffer())
    );
}

type MultipartFormRequestOptions = Omit<RequestOptions, 'body'> & { body: unknown };

/**
 * Returns a request whose body is sent as `media`, `multipart/form-data` unless another multipart media type is given. `encodings` say how the properties they name are written, and `partTypes` give the content type of the parts they name. A body the operation does not require has no request body where the call gives none of its properties.
 *
 * The second argument, the client or its `fetch`, is not used, as the form is written here whatever `fetch` sends it.
 */
export const multipartFormRequestOptions = async (
  opts: MultipartFormRequestOptions,
  _client?: unknown,
  encodings: Record<string, Style> = {},
  partTypes: Record<string, string> = {},
  media: string = 'multipart/form-data',
): Promise<RequestOptions> => {
  if (opts.__optionalBody && Object.values(opts.body ?? {}).every((value) => value === undefined)) {
    return { ...opts, body: undefined };
  }

  const { body, type } = await writeForm(opts.body, encodings, partTypes, media);
  // The content type names the boundary between the parts, so it comes after the caller's headers. The form holds a property the call gives, so the client sends it rather than read it as a body to leave out.
  return {
    ...opts,
    body,
    __optionalBody: false,
    headers: buildHeaders([opts.headers, { 'Content-Type': type }]),
  };
};

/**
 * A part of a multipart body: its name, its content, the name of the file it is, if it is one, and its content type, if it has one.
 */
type Part = {
  name: string;
  content: string | Blob;
  filename?: string | undefined;
  type?: string | undefined;
};

/**
 * Returns a body as `media`, and its content type, which names the boundary between its parts. Each part has a `form-data` disposition that names it, whatever the multipart media type.
 *
 * A property its encoding gives a style is a part for each pair of that style. A file is a part with its name and content type, or else the content type the encoding gives, or `application/octet-stream`. An array or object the encoding does not name is written as the multipart settings say. A value whose encoding is JSON is JSON, and anything else is text.
 */
export const writeForm = async (
  body: unknown,
  encodings: Record<string, Style> = {},
  partTypes: Record<string, string> = {},
  media: string = 'multipart/form-data',
): Promise<{ body: Blob; type: string }> => {
  const parts: Part[] = [];
  const own = <T>(map: Record<string, T>, key: string) =>
    Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
  for (const [key, value] of Object.entries(body || {})) {
    await addParts(parts, key, value, own(encodings, key), own(partTypes, key));
  }

  // A name or file name escapes a quote and a line break, as browsers do.
  const escape = (text: string) => text.replace(/\r/g, '%0D').replace(/\n/g, '%0A').replace(/"/g, '%22');
  const boundary = `----FormBoundary${Array.from({ length: 4 }, () =>
    Math.random().toString(16).slice(2, 10),
  ).join('')}`;
  const chunks: BlobPart[] = [];
  for (const part of parts) {
    let head = `--${boundary}\r\nContent-Disposition: form-data; name="${escape(part.name)}"`;
    if (part.filename !== undefined) head += `; filename="${escape(part.filename)}"`;
    if (part.type) head += `\r\nContent-Type: ${part.type}`;
    chunks.push(`${head}\r\n\r\n`, part.content, '\r\n');
  }
  chunks.push(`--${boundary}--\r\n`);

  const type = `${media}; boundary=${boundary}`;
  return { body: new Blob(chunks as any, { type }), type };
};

/**
 * Returns a body as `FormData`, its properties written as `writeForm` writes them. The second argument, a `fetch`, is not used.
 */
export const createForm = async (body: unknown, _fetch?: unknown): Promise<FormData> => {
  const { body: written, type } = await writeForm(body);
  return new Response(written, { headers: { 'Content-Type': type } }).formData();
};

// A `Blob` is a file, as is a `File`, which is one, and a `Bun.File`, which is one but no `File`.
const isUploadable = (value: unknown) =>
  typeof value === 'object' &&
  value !== null &&
  (value instanceof Response || isAsyncIterable(value) || value instanceof Blob);

const hasUploadableValue = (value: unknown): boolean => {
  if (isUploadable(value)) return true;
  if (Array.isArray(value)) return value.some(hasUploadableValue);
  if (value && typeof value === 'object') {
    for (const k in value) {
      if (hasUploadableValue((value as any)[k])) return true;
    }
  }
  return false;
};

const filePart = async (name: string, value: unknown, type: string | undefined): Promise<Part> => {
  const blob =
    value instanceof Blob ? value
    : value instanceof Response ? await value.blob()
    : await new Response(ReadableStreamFrom(value as AsyncIterable<Uint8Array>)).blob();
  return {
    name,
    content: blob,
    filename: getName(value) ?? 'unknown_file',
    type: blob.type || type || 'application/octet-stream',
  };
};

/**
 * Adds the parts of a property of a multipart body, in order, reading each file as it comes. `null` is JSON where the encoding is JSON, and a pair of the style an encoding gives; inside an array or object it is left out, and a form has no other way to send it, so it is refused at the top.
 */
const addParts = async (
  parts: Part[],
  name: string,
  value: unknown,
  encoding: Style | undefined,
  type: string | undefined,
  top = true,
): Promise<void> => {
  if (value === undefined || (value === null && !top)) return;

  if (value === null && (!encoding || encoding[0] === 'text')) {
    throw new TypeError(
      `A form cannot send null for "${name}": give the text 'null', or leave the property out`,
    );
  }

  if (encoding && encoding[0] !== 'json' && encoding[0] !== 'text') {
    for (const pair of styledPairs(name, value, encoding)) {
      const at = pair.indexOf('=');
      parts.push({
        name: decodeURIComponent(pair.slice(0, at)),
        content: decodeURIComponent(pair.slice(at + 1)),
        type,
      });
    }
    return;
  }

  if (isUploadable(value)) {
    parts.push(await filePart(name, value, type));
    return;
  }

  if (Array.isArray(value)) {
    for (const entry of value) {
      await addParts(parts, encoding ? name : `${name}[]`, entry, encoding, type, false);
    }
    return;
  }

  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    if (!encoding) {
      for (const [property, each] of Object.entries(value)) {
        await addParts(parts, `${name}[${property}]`, each, undefined, undefined, false);
      }
      return;
    }
    // A file inside an object is a part of its own, as JSON cannot contain it, and an object that holds nothing else is sent as those parts alone.
    const rest: Record<string, unknown> = {};
    let filed = false;
    for (const [property, each] of Object.entries(value)) {
      if (hasUploadableValue(each)) {
        filed = true;
        await addParts(parts, `${name}[${property}]`, each, undefined, undefined, false);
      } else {
        rest[property] = each;
      }
    }
    if (!filed || Object.keys(rest).length) {
      parts.push({ name, content: JSON.stringify(rest), type: type ?? 'application/json' });
    }
    return;
  }

  if (encoding?.[0] === 'json') {
    parts.push({ name, content: JSON.stringify(value), type: type ?? 'application/json' });
    return;
  }

  const text = value instanceof Date ? value.toISOString() : String(value);
  parts.push({ name, content: text, type });
};
