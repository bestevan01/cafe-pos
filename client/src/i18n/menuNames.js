// 메뉴 이름 번역 저장소.
//
// 메뉴의 한국어 이름(menu.name)은 주문 항목·이벤트 대상·레시피가 메뉴를 찾는 '키'라서 바꾸지 않는다.
// 번역(name_en, name_vi)은 화면에 보일 때만 이 저장소에서 찾아 쓰고, 없으면 한국어 이름을 그대로 보여 준다.
// 지난 주문도 항목 이름으로 같은 저장소를 찾으므로 현재 번역이 보인다(지워진 메뉴는 한국어 그대로).
//
// 메뉴 목록은 App이 로그인 중에 불러와 여기 채운다(menu_updated 신호가 오면 다시).
// 값이 바뀌면 구독자(App)가 다시 그려져 화면 전체가 새 이름으로 갱신된다.

import { useSyncExternalStore } from 'react';
import i18n from './index';

/** @type {Map<string, {en: string|null, vi: string|null}>} */
const byKo = new Map();
let version = 0;
/** @type {Set<() => void>} */
const listeners = new Set();

/** @param {{name: string, name_en?: string|null, name_vi?: string|null}[]} list 서버의 메뉴 목록 */
export function setMenuTranslations(list) {
    byKo.clear();
    for (const m of list) byKo.set(m.name, { en: m.name_en ?? null, vi: m.name_vi ?? null });
    version++;
    listeners.forEach((fn) => fn());
}

export function clearMenuTranslations() {
    if (byKo.size === 0) return;
    setMenuTranslations([]);
}

/**
 * 화면에 보일 메뉴 이름. 현재 언어의 번역이 있으면 그것, 없으면 한국어 이름.
 * @param {string} koName 저장된 한국어 이름
 */
export function displayMenuName(koName) {
    const tr = byKo.get(koName);
    if (!tr) return koName;
    const lang = (i18n.language ?? 'ko').split('-')[0];
    return (lang === 'en' ? tr.en : lang === 'vi' ? tr.vi : null) || koName;
}

/** App 최상단에서 불러, 번역이 채워지거나 바뀔 때 화면 전체가 다시 그려지게 한다. */
export function useMenuTranslationsVersion() {
    return useSyncExternalStore(
        (fn) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        () => version,
    );
}
