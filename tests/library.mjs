import { build } from 'esbuild';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const url = text => `data:text/javascript;base64,${Buffer.from(text).toString('base64')}`;
const obsidian = url(`
  export class TFile {} export class TFolder {}
  export const normalizePath = p => p;
`);
const result = await build({
  entryPoints: ['src/library.ts'], bundle: true, platform: 'node', format: 'esm', write: false,
  plugins: [{ name: 'mock-vault', setup(build) {
    build.onResolve({ filter: /^obsidian$/ }, () => ({ path: obsidian, external: true }));
  } }],
});
const { TFile, TFolder } = await import(obsidian);
const { collectBooks } = await import(url(result.outputFiles[0].text));

const note = (basename, type = 'book') => Object.assign(new TFile(), { basename, extension: 'md', type });
const folder = (path, ...children) => {
  const dir = Object.assign(new TFolder(), { path, name: path.split('/').pop(), children });
  for (const child of children) child.parent = dir;
  return dir;
};

test('category exports show every matching note only within configured folders', () => {
  const root = folder('books',
    folder('books/微信读书', note('入口'), note('索引', 'moc'),
      folder('books/微信读书/分类1', note('A'), note('B'), note('模板', 'template'))),
    folder('books/微信读书备份', note('C'), note('附属笔记')),
    folder('books/纸质书', note('纸质书'), note('纸质书-豆瓣')),
    folder('books/其他分类', note('D'), note('E')),
  );
  const app = {
    vault: { getAbstractFileByPath: path => path === root.path ? root : null },
    metadataCache: { getFileCache: file => ({ frontmatter: { type: file.type } }) },
  };
  const titles = standaloneFolders => collectBooks(app, {
    folder: 'books', typeValue: 'book,moc', standaloneFolders,
  }).map(book => book.title).sort();
  assert.deepEqual(titles(undefined), ['A', 'C', 'D', '入口', '纸质书']);
  assert.deepEqual(titles(' books/微信读书/ \r\n\r\nbooks/其他分类'), ['A', 'B', 'C', 'D', 'E', '入口', '纸质书']);
});

test('reproduces the reported 16 of 57 and restores all 57 WeRead notes', () => {
  const expected = [];
  const categories = Array.from({ length: 16 }, (_, i) => {
    const category = `分类${i + 1}`;
    const notes = Array.from({ length: i < 9 ? 4 : 3 }, (_, j) => {
      const title = `${category}-图书${j + 1}`;
      expected.push(title);
      return note(title);
    });
    return folder(`books/微信读书/${category}`, ...notes);
  });
  const root = folder('books', folder('books/微信读书', ...categories));
  const app = {
    vault: { getAbstractFileByPath: path => path === root.path ? root : null },
    metadataCache: { getFileCache: () => ({ frontmatter: { type: 'book', doc_type: 'weread' } }) },
  };
  const titles = standaloneFolders => collectBooks(app, {
    folder: 'books', typeValue: 'book', standaloneFolders,
  }).map(book => book.title);
  assert.equal(expected.length, 57);
  assert.equal(titles('').length, 16);
  assert.deepEqual(titles('books/微信读书').sort(), expected.sort());
});
