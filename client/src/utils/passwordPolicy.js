// 비밀번호 정책: 회원가입 / 비밀번호 변경에서 공통으로 사용한다.
// 서버(server/utils/passwordPolicy.js)와 규칙을 동일하게 유지할 것.
// labelKey는 번역 키(auth 네임스페이스)다. 화면에서 t(labelKey)로 푼다.
/** @type {{key: string, labelKey: string, test: (pw: string) => boolean}[]} */
export const PASSWORD_RULES = [
    { key: 'length', labelKey: 'password.length', test: (pw) => pw.length >= 8 },
    { key: 'letter', labelKey: 'password.letter', test: (pw) => /[A-Za-z]/.test(pw) },
    { key: 'number', labelKey: 'password.number', test: (pw) => /[0-9]/.test(pw) },
    { key: 'special', labelKey: 'password.special', test: (pw) => /[^A-Za-z0-9]/.test(pw) },
];

// 모든 규칙을 통과해야 강력한 비밀번호로 인정
export function isStrongPassword(pw = '') {
    return PASSWORD_RULES.every((r) => r.test(pw));
}
