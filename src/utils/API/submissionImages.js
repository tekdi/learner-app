// The QuML player copies question / option HTML into the assessment result.
// Images in that HTML need care before the result is sent to the tracking API:
//  - http://localhost:8080/... links (offline copies, see qumlOfflineImages.js)
//    only open on this device, so the original S3/CDN URL is put back.
//  - base64 images push the body over the API's 100 KB limit (413), so the
//    attempt could never be submitted or synced. They have no public URL, so a
//    marker is sent instead. Same for local links whose original is unknown.
const LOCAL_URL_REGEX = /https?:\/\/(?:localhost|127\.0\.0\.1):8080(\/[^"'\s<>]+)/gi;
const UNSHARABLE_IMG_TAG_REGEX =
  /<img\b[^>]*?(?:data:image\/|https?:\/\/(?:localhost|127\.0\.0\.1):8080\/)[^>]*>/gi;
const INLINE_IMG_URI_REGEX = /data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]*/gi;
export const IMAGE_PLACEHOLDER = '[image]';

// Copies value, applying mapString to every string in it.
const mapStrings = (value, mapString) => {
  if (typeof value === 'string') {
    return mapString(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => mapStrings(item, mapString));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        mapStrings(item, mapString),
      ])
    );
  }
  return value;
};

/** Replaces local image links using a { localPath: originalUrl } map. */
export const restoreImageUrls = (value, originalUrls) =>
  mapStrings(value, (text) =>
    text.replace(LOCAL_URL_REGEX, (match, path) => originalUrls[path] || match)
  );

/** Replaces base64 images and remaining local image links with a marker. */
export const stripUnsharableImages = (value) =>
  mapStrings(value, (text) =>
    text
      .replace(UNSHARABLE_IMG_TAG_REGEX, IMAGE_PLACEHOLDER)
      .replace(INLINE_IMG_URI_REGEX, '')
  );
