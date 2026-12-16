// i18next 초기화.
//
// 한국어는 기본 번들에 넣는다. 지금까지 화면이 한국어였고, 번역이 없는 키의 폴백이기도 하다.
// 영어·베트남어는 그 언어로 바꿀 때 처음 내려받는다(Vite가 파일마다 별도 조각으로 나눈다).
//
// 번역 파일은 locales/<언어>/<네임스페이스>.json. 네임스페이스는 화면 묶음 단위이고,
// 한국어 폴더에 있는 파일 목록이 곧 네임스페이스 목록이다. 새 파일을 만들면 자동으로 잡힌다.

import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { DEFAULT_LANGUAGE, parseLanguage } from './languages';

/** @typedef {import('./languages').LanguageCode} LanguageCode */

/** @param {string} path '../locales/ko/common.json' → 'common' */
const nsOf = (path) => /** @type {string} */ (path.split('/').pop()).replace(/\.json$/, '');

const koModules = import.meta.glob('../locales/ko/*.json', { eager: true, import: 'default' });
/** @type {Record<string, any>} */
const koResources = Object.fromEntries(Object.entries(koModules).map(([p, m]) => [nsOf(p), m]));

/** @type {Record<string, Record<string, () => Promise<any>>>} */
const lazyModules = {
    en: import.meta.glob('../locales/en/*.json', { import: 'default' }),
    vi: import.meta.glob('../locales/vi/*.json', { import: 'default' }),
};

/** applyLanguage 호출 순번. 가장 최근 호출만 화면에 반영한다. */
let latestRequest = 0;

/** 이미 내려받은 언어. 같은 언어를 다시 고를 때 또 받지 않는다. */
const loaded = new Set(['ko']);

/** @param {LanguageCode} lng */
async function loadBundles(lng) {
    if (loaded.has(lng)) return;
    const entries = Object.entries(lazyModules[lng] ?? {});
    const bundles = await Promise.all(entries.map(async ([p, load]) => [nsOf(p), await load()]));
    for (const [ns, data] of bundles) i18n.addResourceBundle(lng, ns, data, true, true);
    loaded.add(lng);
}

void i18n.use(initReactI18next).init({
    lng: DEFAULT_LANGUAGE,
    fallbackLng: DEFAULT_LANGUAGE, // 번역이 비어 있으면 한국어로 — 빈 칸이나 키 이름이 화면에 나오지 않게
    resources: { ko: koResources },
    ns: Object.keys(koResources),
    defaultNS: 'common',
    interpolation: { escapeValue: false }, // React가 이미 이스케이프한다
    react: { useSuspense: false },
});

// 접근성·번역 도구·하이픈 처리를 위해 문서 언어를 현재 언어와 맞춘다.
i18n.on('languageChanged', (lng) => {
    document.documentElement.lang = lng;
});

/**
 * 표시 언어를 바꾼다(저장은 하지 않는다 — 저장은 useLanguage의 saveLanguage).
 * 번역 파일을 받는 동안에는 이전 언어를 그대로 보여 주다가, 준비되면 한 번에 바꾼다.
 * @param {unknown} code
 */
export async function applyLanguage(code) {
    const lng = parseLanguage(code) ?? DEFAULT_LANGUAGE;
    // 요청 순서를 기억한다. 영어를 내려받는 중에(느린 망) 로그인해서 이미 받아 둔 한국어가 먼저
    // 적용되면, 뒤늦게 끝난 영어가 계정 언어를 덮어쓰게 된다. 가장 마지막 요청만 적용한다.
    const ticket = ++latestRequest;
    if (i18n.language === lng) return;
    try {
        await loadBundles(lng);
    } catch (err) {
        // 네트워크가 끊겨 번역 파일을 못 받았다. 한국어로 두는 편이 빈 화면보다 낫다.
        console.error(`[i18n] ${lng} 번역 파일을 불러오지 못했습니다`, err);
        return;
    }
    if (ticket !== latestRequest) return; // 기다리는 사이 더 새로운 요청이 들어왔다
    await i18n.changeLanguage(lng);
}

export default i18n;
