// 앱이 지원하는 표시 언어. 서버의 server/utils/languages.js와 같은 목록이다.
// 언어를 추가할 때는 양쪽과 locales/<코드>/ 폴더를 함께 만든다.

/**
 * 언어 이름은 번역하지 않고 그 언어로 적는다. 알아보지 못하는 언어로 바뀐 화면에서도
 * 자기 언어를 찾아 되돌릴 수 있어야 하기 때문이다.
 * @typedef {'ko'|'en'|'vi'} LanguageCode
 * @type {ReadonlyArray<{code: LanguageCode, label: string, flag: string}>}
 */
export const LANGUAGES = [
    { code: 'ko', label: '한국어', flag: '🇰🇷' },
    { code: 'en', label: 'English', flag: '🇺🇸' },
    { code: 'vi', label: 'Tiếng Việt', flag: '🇻🇳' },
];

/** @type {LanguageCode} */
export const DEFAULT_LANGUAGE = 'ko';

/**
 * 'en-US', 'vi_VN' 같은 값을 지원 언어 코드로 바꾼다. 지원하지 않으면 null.
 * @param {unknown} raw
 * @returns {LanguageCode|null}
 */
export function parseLanguage(raw) {
    if (typeof raw !== 'string') return null;
    const base = raw.trim().toLowerCase().split(/[-_]/)[0];
    return LANGUAGES.find((l) => l.code === base)?.code ?? null;
}

/**
 * 기기(브라우저) 언어를 감지한다. 로그인·회원가입 화면에서만 쓴다.
 *
 * navigator.languages는 사용자가 정한 우선순위 순서다. 앞에서부터 보아 처음으로
 * 지원하는 언어를 고른다 — 예) ['fr-FR', 'vi'] 이면 프랑스어는 건너뛰고 베트남어.
 * 하나도 맞지 않으면 한국어.
 * @returns {LanguageCode}
 */
export function detectDeviceLanguage() {
    // 개발 서버에서만: 기기 언어를 바꾸지 않고 감지 결과를 흉내 낸다.
    //   http://localhost:5173/?lang=vi   → 이 탭에서 계속 베트남어 기기처럼 동작(sessionStorage에 기억)
    //   http://localhost:5173/?lang=     → 해제
    // import.meta.env.DEV는 빌드 때 false로 치환되어 이 블록은 운영 번들에 들어가지 않는다.
    if (import.meta.env.DEV) {
        const q = new URLSearchParams(location.search).get('lang');
        if (q !== null) {
            if (q) sessionStorage.setItem('devLang', q);
            else sessionStorage.removeItem('devLang');
        }
        const forced = parseLanguage(sessionStorage.getItem('devLang'));
        if (forced) return forced;
    }
    const prefs = navigator.languages?.length ? navigator.languages : [navigator.language];
    for (const p of prefs) {
        const found = parseLanguage(p);
        if (found) return found;
    }
    return DEFAULT_LANGUAGE;
}
