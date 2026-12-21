import { multipartFormRequestOptions, createForm, writeForm } from 'isaacus/internal/uploads';
import { toFile } from 'isaacus/core/uploads';

// Returns each part of a multipart body as its name, file name, content type, and content.
async function partsOf(form: { body: Blob; type: string }) {
  const boundary = form.type.split('boundary=')[1]!;
  const text = await form.body.text();
  return text
    .split(`--${boundary}`)
    .slice(1, -1)
    .map((chunk) => {
      const [head, ...rest] = chunk.slice(2).split('\r\n\r\n');
      return {
        name: /name="([^"]*)"/.exec(head!)![1],
        filename: /filename="([^"]*)"/.exec(head!)?.[1],
        type: /Content-Type: (.*)/.exec(head!)?.[1],
        content: rest.join('\r\n\r\n').slice(0, -2),
      };
    });
}

describe('form data validation', () => {
  test('valid values do not error', async () => {
    const options = await multipartFormRequestOptions({
      body: {
        foo: 'foo',
        string: 1,
        bool: true,
        file: await toFile(Buffer.from('some-content')),
        blob: new Blob(['Some content'], { type: 'text/plain' }),
      },
    });
    expect(options.body).toBeInstanceOf(Blob);
  });

  test('a blob is sent as a file, with its own content type', async () => {
    const parts = await partsOf(
      await writeForm({ blob: new Blob(['Some content'], { type: 'text/plain' }) }),
    );
    expect(parts).toEqual([
      { name: 'blob', filename: 'unknown_file', type: 'text/plain', content: 'Some content' },
    ]);
  });

  test('null is refused, except as JSON', async () => {
    await expect(() => multipartFormRequestOptions({ body: { null: null } })).rejects.toThrow(TypeError);
    expect(await partsOf(await writeForm({ null: null }, { null: ['json', false, false] }))).toEqual([
      { name: 'null', filename: undefined, type: 'application/json', content: 'null' },
    ]);
  });

  test('a form is given as `FormData`', async () => {
    const form = await createForm({
      foo: undefined,
      bar: 'baz',
      file: await toFile(Buffer.from('PNG'), 'i.png'),
    });
    expect(form.has('foo')).toBe(false);
    expect(form.get('bar')).toBe('baz');
    expect((form.get('file') as File).name).toBe('i.png');
  });

  test('a quote or line break in a name is escaped', async () => {
    const parts = await partsOf(await writeForm({ 'a"b\r\nc': 'x' }));
    expect(parts.map((part) => part.name)).toEqual(['a%22b%0D%0Ac']);
  });

  test('undefined is stripped', async () => {
    const parts = await partsOf(await writeForm({ foo: undefined, bar: 'baz' }));
    expect(parts.map((part) => [part.name, part.content])).toEqual([['bar', 'baz']]);
  });

  test('nested undefined property is stripped', async () => {
    const parts = await partsOf(await writeForm({ bar: { foo: 'string', baz: undefined } }));
    expect(parts.map((part) => [part.name, part.content])).toEqual([['bar[foo]', 'string']]);
  });

  test('nested undefined array item is stripped', async () => {
    expect(await partsOf(await writeForm({ bar: [undefined, undefined] }))).toEqual([]);

    const parts = await partsOf(await writeForm({ bar: [undefined, 'foo'] }));
    expect(parts.map((part) => [part.name, part.content])).toEqual([['bar[]', 'foo']]);
  });

  test('a property its encoding names is written as it says', async () => {
    const parts = await partsOf(
      await writeForm(
        { tags: ['x', 'y'], id: 'i', file: await toFile(Buffer.from('PNG'), 'i.png') },
        { tags: ['form', false, false], id: ['json', false, false] },
        { file: 'image/png' },
      ),
    );
    expect(parts.map((part) => [part.name, part.type, part.content])).toEqual([
      ['tags', undefined, 'x,y'],
      ['id', 'application/json', '"i"'],
      ['file', 'image/png', 'PNG'],
    ]);
  });
});
