// 숫자·날짜·금액 표기. 현재 표시 언어를 따른다.
//
// 이전에는 toLocaleString()/toLocaleDateString()에 로케일을 넘기지 않아 '기기 설정'대로 나왔다.
// 한국어 화면인데 기기가 영어면 날짜가 '12/16/2026'으로 보이는 식이다. 화면 언어와 같은 규칙으로
// 통일한다. 시간대는 건드리지 않는다 — 매장은 한국에 있고 영업일 경계는 KST다(utils/kstDate).

import i18n from './index';

/** 'ko' → 'ko-KR'. Intl이 지역별 규칙을 고르게 한다. */
const INTL_LOCALE = { ko: 'ko-KR', en: 'en-US', vi: 'vi-VN' };

/** @returns {string} */
const locale = () => INTL_LOCALE[/** @type {'ko'|'en'|'vi'} */ (i18n.language)] ?? 'ko-KR';

/**
 * 1234567 → '1,234,567'(ko·en) / '1.234.567'(vi)
 * @param {number|string} n
 * @param {Intl.NumberFormatOptions} [options]
 */
export function formatNumber(n, options) {
    return new Intl.NumberFormat(locale(), options).format(Number(n));
}

/**
 * 큰 수를 줄여 쓴다. 1.2만(ko) / 12K(en) / 12 N(vi). 막대그래프 축처럼 자리가 좁은 곳에 쓴다.
 * 줄이는 단위는 언어마다 다르므로(만 / 천) 직접 나누지 않고 Intl에 맡긴다.
 * @param {number|string} n
 */
export function formatCompact(n) {
    return new Intl.NumberFormat(locale(), { notation: 'compact', maximumFractionDigits: 1 }).format(Number(n));
}

/**
 * 금액. 통화는 항상 원화이며 환산하지 않는다 — 언어가 바뀌어도 값은 그대로다.
 * 기호의 위치·모양(1,000원 / ₩1,000 / 1.000 ₩)은 common.json의 format.won에서 언어별로 정한다.
 * @param {number|string} n
 */
export function formatWon(n) {
    return i18n.t('common:format.won', { value: formatNumber(n) });
}

/**
 * 날짜. 2026-12-16 → 2026. 12. 16.(ko) / 12/16/2026(en) / 16/12/2026(vi)
 * @param {Date|string|number} d
 * @param {Intl.DateTimeFormatOptions} [options]
 */
export function formatDate(d, options) {
    return new Intl.DateTimeFormat(locale(), options).format(new Date(d));
}

/**
 * 날짜와 시각.
 * @param {Date|string|number} d
 * @param {Intl.DateTimeFormatOptions} [options]
 */
export function formatDateTime(d, options) {
    return new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short', ...options }).format(
        new Date(d),
    );
}
