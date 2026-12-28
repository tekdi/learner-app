import {
  restoreImageUrls,
  stripUnsharableImages,
} from '../src/utils/API/submissionImages';
import {
  localizeQumlImages,
  readOriginalImageUrls,
} from '../src/utils/Helper/qumlOfflineImages';

const mockFiles = {};
let mockFailing = null;
jest.mock('react-native-fs', () => ({
  DocumentDirectoryPath: '/docs',
  mkdir: async () => {},
  exists: async (p) => p in mockFiles,
  readFile: async (p) => mockFiles[p],
  writeFile: async (p, data) => {
    mockFiles[p] = data;
  },
  moveFile: async (from, to) => {
    mockFiles[to] = mockFiles[from];
    delete mockFiles[from];
  },
  unlink: async (p) => {
    delete mockFiles[p];
  },
  downloadFile: ({ fromUrl, toFile }) => {
    const ok = fromUrl !== mockFailing;
    if (ok) mockFiles[toFile] = 'bytes';
    return { promise: Promise.resolve({ statusCode: ok ? 200 : 500 }) };
  },
}));

const img = `<img alt="a" src="data:image/png;base64,${'iVBORw0K'.repeat(40000)}">`;

test('shrinks an image assessment below the 100 KB API limit, keeping answers', () => {
  const score = [
    {
      sectionId: 's1',
      data: [
        {
          item: {
            id: 'q1',
            title: `<p>Pick one</p>${img}`,
            maxscore: 1,
            params: [{ value: { body: `<p>${img}</p>`, value: 0 }, answer: true }],
          },
          pass: 'Yes',
          score: 1,
          resvalues: [{ label: `<p>${img}</p>`, value: 0, selected: true }],
        },
      ],
    },
  ];
  const before = JSON.stringify(score);
  const out = stripUnsharableImages(score);
  expect(before.length).toBeGreaterThan(102400);
  expect(JSON.stringify(out).length).toBeLessThan(1000);
  expect(out[0].data[0]).toEqual({
    item: {
      id: 'q1',
      title: '<p>Pick one</p>[image]',
      maxscore: 1,
      params: [{ value: { body: '<p>[image]</p>', value: 0 }, answer: true }],
    },
    pass: 'Yes',
    score: 1,
    resvalues: [{ label: '<p>[image]</p>', value: 0, selected: true }],
  });
  expect(JSON.stringify(score)).toBe(before);
});

test('leaves text, URL images and empty values unchanged', () => {
  const value = {
    a: '<p>x</p><img src="https://cdn/x.png">',
    b: null,
    c: undefined,
    d: [],
    e: 0,
  };
  expect(stripUnsharableImages(value)).toEqual(value);
});

test('removes bare data URIs and keeps neighbouring URL images', () => {
  expect(stripUnsharableImages('data:image/png;base64,iVBORw0K')).toBe('');
  expect(stripUnsharableImages(`<img src="https://cdn/x.png">${img}<b>t</b>`)).toBe(
    '<img src="https://cdn/x.png">[image]<b>t</b>'
  );
});

test('download then submit sends the original URLs, including after a retry', async () => {
  const s3 = 'https://bucket.s3.ap-south-1.amazonaws.com/a/x.png?v=1&amp;k=2';
  const cdn = 'https://cdn.example.org/b/y.jpg';
  const html = `<p><img src="${s3}"></p><img src='${cdn}'>`;
  const questions = { q: { title: html, inline: img } };

  mockFailing = cdn;
  await localizeQumlImages('do_1', questions, null);
  expect(questions.q.title).toContain('localhost:8080/do_1/images/');
  expect(questions.q.title).toContain(cdn);

  mockFailing = null;
  await localizeQumlImages('do_1', questions, null);
  expect(questions.q.title).not.toContain('https://');

  const sent = stripUnsharableImages(
    restoreImageUrls(questions, await readOriginalImageUrls('do_1'))
  );
  expect(sent.q).toEqual({ title: html, inline: '[image]' });
});

test('assessments saved without a URL map send a marker, not a localhost link', async () => {
  const originals = await readOriginalImageUrls('do_old');
  expect(originals).toEqual({});
  const old = '<p>Q</p><img src="http://localhost:8080/do_old/images/a.png">';
  expect(stripUnsharableImages(restoreImageUrls(old, originals))).toBe(
    '<p>Q</p>[image]'
  );
});
