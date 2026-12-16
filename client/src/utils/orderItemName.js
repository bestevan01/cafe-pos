// 주문 항목 이름 규칙.
//
// 샷을 추가한 잔은 주문 항목 이름에 접미사를 붙여 저장한다: '아메리카노 (샷추가 2개)'.
// 이 형식은 '화면 문구'가 아니라 DB와 서버가 읽는 데이터 형식이다 — 서버(routes/order.routes.js의
// resolveBaseUnitPrice)가 같은 정규식으로 이름을 풀어 단가를 다시 계산하고, 이미 저장된 주문도 이 형식이다.
// 그래서 번역하지 않는다. 언어를 바꿔도 저장되는 값은 같아야 한다.
//
// 대신 화면에 보일 때만 접미사를 현재 언어로 바꿔 보여 준다(displayOrderItemName).
// ⚠️ 형식을 바꾸려면 서버의 정규식과 기존 데이터 이전을 함께 해야 한다.

import i18n from '../i18n';
import { displayMenuName } from '../i18n/menuNames';

/** 저장 형식의 접미사. 서버와 같은 모양이어야 한다. */
const SHOT_SUFFIX = /^(.*) \(샷추가 (\d+)개\)$/;
/** 예전 형식(1샷). 서버도 호환한다. */
const LEGACY_SHOT_SUFFIX = ' (샷추가)';

/**
 * 저장할 항목 이름을 만든다.
 * @param {string} baseName 메뉴 이름(한국어 원본 — 서버가 메뉴 표에서 이 이름으로 찾는다)
 * @param {number} shots
 */
export function buildOrderItemName(baseName, shots) {
    return shots > 0 ? `${baseName} (샷추가 ${shots}개)` : baseName;
}

/**
 * 저장된 항목 이름에서 메뉴 이름과 추가 샷 수를 분리한다.
 * @param {string} name
 * @returns {{baseName: string, shots: number}}
 */
export function parseOrderItemName(name) {
    const m = SHOT_SUFFIX.exec(name);
    if (m) return { baseName: m[1], shots: parseInt(m[2], 10) };
    if (name.endsWith(LEGACY_SHOT_SUFFIX)) return { baseName: name.slice(0, -LEGACY_SHOT_SUFFIX.length), shots: 1 };
    return { baseName: name, shots: 0 };
}

/** 샷이 추가된 항목인가(주문 카드에서 강조색을 입힌다). @param {string} name */
export function hasShots(name) {
    return parseOrderItemName(name).shots > 0;
}

/**
 * 화면에 보일 이름. 접미사는 현재 언어로 바꾼다.
 * @param {string} name 저장된 항목 이름
 */
export function displayOrderItemName(name) {
    const { baseName, shots } = parseOrderItemName(name);
    const shown = displayMenuName(baseName);
    return shots > 0 ? `${shown} (${i18n.t('pos:order.shotSuffix', { count: shots })})` : shown;
}
