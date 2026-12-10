import RNFS from 'react-native-fs';

// Offline images for QuML assessments.
//
// Question / option HTML references images by absolute CDN URL
// (<img src="https://cdn.../x.png">). For offline play we download every such
// image into the assessment folder and rewrite the stored JSON to point at the
// local copy, served by the StaticServer that StandAlonePlayer starts on
// localhost:8080 with DocumentDirectoryPath as its root:
//
//   DocumentDirectoryPath/<do_id>/<do_id>.json     questions (rewritten)
//   DocumentDirectoryPath/<do_id>/images/<file>    downloaded images
//
// A localhost URL is stored instead of a file:// path because the iOS
// container path can change across app updates.

// Bump when the localisation logic changes so stored assessments are redone.
export const QUML_OFFLINE_IMAGES_VERSION = 1;
export const QUML_LOCAL_SERVER_URL = 'http://localhost:8080';

const IMAGE_FOLDER = 'images';
const CONCURRENCY = 4;
const IMG_SRC_REGEX = /(<img\b[^>]*?\bsrc\s*=\s*)(["'])(https?:\/\/[^"']+)\2/gi;

const isRemoteUrl = (url) =>
  typeof url === 'string' &&
  /^https?:\/\//i.test(url) &&
  !/^https?:\/\/(localhost|127\.0\.0\.1)([:/]|$)/i.test(url);

// Media entries ({ type: 'image', src, baseUrl }) are used by the QuML
// player's setImageZoom() to overwrite <img data-asset-variable> sources at
// runtime, so they must point to the local copy as well.
const mediaImageUrl = (node) => {
  if (node?.type !== 'image' || typeof node?.src !== 'string') {
    return null;
  }
  if (isRemoteUrl(node.src)) {
    return node.src;
  }
  if (typeof node.baseUrl === 'string' && isRemoteUrl(node.baseUrl + node.src)) {
    return node.baseUrl + node.src;
  }
  return null;
};

// Visits every object and string in the tree. Strings are replaced in place
// when visitString returns a different value.
const walk = (node, visitObject, visitString) => {
  if (!node || typeof node !== 'object') {
    return;
  }
  visitObject(node);
  Object.keys(node).forEach((key) => {
    const value = node[key];
    if (typeof value === 'string') {
      const next = visitString(value);
      if (next !== value) {
        node[key] = next;
      }
    } else if (value && typeof value === 'object') {
      walk(value, visitObject, visitString);
    }
  });
};

const hashString = (value) => {
  let hash = 5381;
  for (let i = 0; i < value.length; i++) {
    hash = ((hash << 5) + hash + value.charCodeAt(i)) | 0;
  }
  return (hash >>> 0).toString(36);
};

const fileNameFor = (url) => {
  const path = url.split(/[?#]/)[0];
  let base = path.substring(path.lastIndexOf('/') + 1);
  try {
    base = decodeURIComponent(base);
  } catch (e) {
    // keep raw name
  }
  const dot = base.lastIndexOf('.');
  const ext =
    dot > 0
      ? base
          .slice(dot)
          .toLowerCase()
          .replace(/[^a-z0-9.]/g, '')
          .slice(0, 6)
      : '';
  const name = (dot > 0 ? base.slice(0, dot) : base)
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .slice(0, 60);
  // hash keeps names unique when different folders hold the same file name
  return `${hashString(url)}_${name || 'image'}${ext}`;
};

const downloadOnce = async (fromUrl, toFile) => {
  const tempFile = `${toFile}.part`;
  try {
    const result = await RNFS.downloadFile({
      fromUrl,
      toFile: tempFile,
      connectionTimeout: 15000,
      readTimeout: 30000,
    }).promise;
    if (result?.statusCode >= 200 && result?.statusCode < 300) {
      await RNFS.moveFile(tempFile, toFile);
      return true;
    }
    console.log('quml image download failed', fromUrl, result?.statusCode);
  } catch (error) {
    console.log('quml image download error', fromUrl, error?.message);
  }
  try {
    if (await RNFS.exists(tempFile)) {
      await RNFS.unlink(tempFile);
    }
  } catch (e) {
    // ignore cleanup failure
  }
  return false;
};

const downloadImage = async (url, toFile) => {
  if (await RNFS.exists(toFile)) {
    return true;
  }
  // HTML attribute values may carry &amp; in query strings
  const fromUrl = url.replace(/&amp;/g, '&');
  return (await downloadOnce(fromUrl, toFile)) || downloadOnce(fromUrl, toFile);
};

/**
 * Downloads every remote image referenced by the given QuML objects into
 * DocumentDirectoryPath/<doId>/images and rewrites the objects in place to use
 * the local copies. Images that fail to download keep their remote URL so the
 * assessment still works online.
 *
 * Sets contentObj.offlineImagesVersion when every image is available locally,
 * so StandAlonePlayer knows not to retry.
 *
 * @param {string} doId assessment do_id (folder name)
 * @param {object} fileContent object written to <do_id>.json ({ result: { questions } })
 * @param {object} contentObj question set stored in AsyncStorage under doId
 * @param {(done: number, total: number) => void} [onProgress]
 * @returns {Promise<{ total: number, failed: string[] }>}
 */
export const localizeQumlImages = async (
  doId,
  fileContent,
  contentObj,
  onProgress
) => {
  const targets = [fileContent, contentObj].filter(Boolean);

  // 1. collect remote image URLs
  const urls = new Set();
  targets.forEach((target) =>
    walk(
      target,
      (node) => {
        const url = mediaImageUrl(node);
        if (url) {
          urls.add(url);
        }
      },
      (value) => {
        if (value.indexOf('<img') !== -1) {
          value.replace(IMG_SRC_REGEX, (match, prefix, quote, url) => {
            if (isRemoteUrl(url)) {
              urls.add(url);
            }
            return match;
          });
        }
        return value;
      }
    )
  );

  const list = Array.from(urls);
  const failed = [];
  const localUrls = {};

  // 2. download with limited concurrency
  if (list.length > 0) {
    const imageDir = `${RNFS.DocumentDirectoryPath}/${doId}/${IMAGE_FOLDER}`;
    await RNFS.mkdir(imageDir);
    let next = 0;
    let done = 0;
    const worker = async () => {
      while (next < list.length) {
        const url = list[next++];
        const fileName = fileNameFor(url);
        if (await downloadImage(url, `${imageDir}/${fileName}`)) {
          localUrls[url] = `/${doId}/${IMAGE_FOLDER}/${fileName}`;
        } else {
          failed.push(url);
        }
        done++;
        if (onProgress) {
          onProgress(done, list.length);
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, list.length) }, worker)
    );

    // 3. rewrite references to the local copies
    targets.forEach((target) =>
      walk(
        target,
        (node) => {
          const url = mediaImageUrl(node);
          if (url && localUrls[url]) {
            node.baseUrl = QUML_LOCAL_SERVER_URL;
            node.src = localUrls[url];
          }
        },
        (value) =>
          value.indexOf('<img') === -1
            ? value
            : value.replace(IMG_SRC_REGEX, (match, prefix, quote, url) =>
                localUrls[url]
                  ? `${prefix}${quote}${QUML_LOCAL_SERVER_URL}${localUrls[url]}${quote}`
                  : match
              )
      )
    );
  }

  if (contentObj && failed.length === 0) {
    contentObj.offlineImagesVersion = QUML_OFFLINE_IMAGES_VERSION;
  }
  if (failed.length > 0) {
    console.log(`quml ${doId}: ${failed.length}/${list.length} images not saved offline`);
  }
  return { total: list.length, failed };
};
