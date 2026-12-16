// 서버 에러 응답을 사용자 언어의 문장으로 바꾼다.
//
// 서버는 { success: false, code, message(한국어), params }로 답한다(server/utils/apiError.js).
//   1) code가 있고 locales/<언어>/errors.json에 번역이 있으면 그 문장
//   2) 없으면 서버가 준 message(한국어) — 아직 code로 옮기지 않은 예전 응답이 여기로 온다
//   3) 응답 자체가 없으면(네트워크 오류 등) fallback
//
// 사용: notify(apiErrorMessage(err, t('cashier:orderFailed')), { icon: '⚠️' });

import i18n from './index';

/**
 * @param {any} err  axios 에러
 * @param {string} [fallback]  서버가 아무 말도 안 했을 때 보여 줄 문장
 * @returns {string}
 */
export function apiErrorMessage(err, fallback = '') {
    const data = err?.response?.data;
    const code = data?.code;
    if (code && i18n.exists(`errors:${code}`)) {
        return String(i18n.t(`errors:${code}`, data.params ?? {}));
    }
    return data?.message || fallback;
}
