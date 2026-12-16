// 관리자가 입력한 이름(이벤트·점검 항목·회차·재고 품목·단위·점검 안내)의 번역 저장소.
//
// 메뉴 이름(menuNames.js)과 같은 방식이다: 저장된 한국어 값을 키로 현재 번역을 찾고, 없으면 한국어 그대로.
// 지난 기록도 그때 복사해 둔 한국어 문구로 찾으므로, 이름이 바뀌지 않았다면 번역돼 보인다.
// App이 로그인 중에 불러와 채운다(translations_updated 신호가 오면 다시).

import { useSyncExternalStore } from 'react';
import i18n from './index';

/** @typedef {'event'|'hygieneItem'|'slot'|'inventoryItem'|'unit'|'guide'} ContentKind */

/** @type {Map<string, {en: string|null, vi: string|null}>} */
const entries = new Map();
let version = 0;
/** @type {Set<() => void>} */
const listeners = new Set();

/** @param {Partial<Record<ContentKind, {ko: string, en: string|null, vi: string|null}[]>>} data 서버 /api/translations */
export function setContentTranslations(data) {
    entries.clear();
    for (const [kind, rows] of Object.entries(data)) {
        for (const r of rows ?? []) entries.set(`${kind}:${r.ko}`, { en: r.en, vi: r.vi });
    }
    version++;
    listeners.forEach((fn) => fn());
}

export function clearContentTranslations() {
    if (entries.size === 0) return;
    setContentTranslations({});
}

/**
 * 화면에 보일 이름.
 * @param {ContentKind} kind
 * @param {string} koText 저장된 한국어 값
 */
export function displayName(kind, koText) {
    const tr = entries.get(`${kind}:${koText}`);
    if (!tr) return koText;
    const lang = (i18n.language ?? 'ko').split('-')[0];
    return (lang === 'en' ? tr.en : lang === 'vi' ? tr.vi : null) || koText;
}

/** App 최상단에서 불러, 번역이 채워지거나 바뀔 때 화면 전체가 다시 그려지게 한다. */
export function useContentTranslationsVersion() {
    return useSyncExternalStore(
        (fn) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        () => version,
    );
}
