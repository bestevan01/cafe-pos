// 에러 응답 규약.
//
// 예전에는 사용자에게 보일 한국어 문장을 서버가 직접 message에 담아 보냈다. 다국어가 되면
// 서버가 어느 언어로 말할지 알 수 없으므로, 에러에 '무슨 일인지'를 나타내는 code와 문장에 끼울
// 값(params)을 함께 보낸다. 클라이언트가 code로 자기 언어 문장을 찾는다
// (client/src/i18n/apiError.js, 번역은 locales/{언어}/errors.json).
//
// message(한국어)는 그대로 남긴다 — 아직 code를 모르는 예전 클라이언트와 로그가 읽는다.
// 클라이언트는 code가 없거나 번역이 없으면 message를 그대로 보여 준다.
//
//   return fail(res, 400, 'username_required', '아이디를 입력해주세요.');
//   return fail(res, 400, 'invalid_language', '지원하지 않는 언어입니다.', { supported: 'ko, en, vi' });

/**
 * @param {import('express').Response} res
 * @param {number} status
 * @param {string} code  snake_case. locales/{언어}/errors.json의 키와 같아야 한다
 * @param {string} message  한국어 기본 문장(폴백)
 * @param {Record<string, string|number>} [params]  문장 안의 {{값}}
 * @param {Record<string, any>} [extra]  그대로 body에 합칠 값(예: { debug_info })
 */
function fail(res, status, code, message, params, extra) {
    return res.status(status).json({ success: false, code, message, ...(params ? { params } : {}), ...extra });
}

module.exports = { fail };
