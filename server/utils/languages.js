// 앱이 지원하는 표시 언어. 클라이언트의 client/src/i18n/languages.js와 같은 목록이다.
// 언어를 추가할 때는 양쪽을 함께 고친다.

const SUPPORTED_LANGUAGES = /** @type {const} */ (['ko', 'en', 'vi']);
const DEFAULT_LANGUAGE = 'ko';

/**
 * 들어온 값을 지원 언어로 정규화한다. 'en-US' 같은 지역 코드는 앞부분만 본다.
 * 지원하지 않는 값은 null — 호출하는 쪽이 "잘못된 요청"으로 거절할지 기본값으로 둘지 정한다.
 *
 * @param {unknown} raw
 * @returns {'ko'|'en'|'vi'|null}
 */
function parseLanguage(raw) {
    if (typeof raw !== 'string') return null;
    const base = raw.trim().toLowerCase().split(/[-_]/)[0];
    return /** @type {any} */ (SUPPORTED_LANGUAGES).includes(base) ? /** @type {any} */ (base) : null;
}

/**
 * DB에서 읽은 값을 안전하게 지원 언어로 바꾼다. 비정상 값은 기본 언어로 둔다.
 * @param {unknown} raw
 */
function languageOrDefault(raw) {
    return parseLanguage(raw) ?? DEFAULT_LANGUAGE;
}

module.exports = { SUPPORTED_LANGUAGES, DEFAULT_LANGUAGE, parseLanguage, languageOrDefault };
