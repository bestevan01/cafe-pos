// 관리자가 입력하는 번역 값(…_en, …_vi)을 다루는 공통 함수.

/**
 * 앞뒤 공백을 털고 길이를 자른다. 빈 문자열이면 null(= 번역 없음, 한국어를 보여 준다).
 * @param {unknown} v @param {number} max
 */
const cleanTranslation = (v, max) => {
    const s = String(v ?? '')
        .trim()
        .slice(0, max);
    return s === '' ? null : s;
};

/**
 * 요청 본문에 온 번역 칸만 골라 UPDATE 목록에 덧붙인다. 컬럼 이름은 호출부의 상수만 넘긴다.
 * @param {any} body @param {string[]} columns @param {number} max
 * @param {string[]} fields @param {any[]} values
 */
function appendTranslations(body, columns, max, fields, values) {
    for (const col of columns) {
        if (body?.[col] === undefined) continue;
        fields.push(`${col} = ?`);
        values.push(cleanTranslation(body[col], max));
    }
}

module.exports = { cleanTranslation, appendTranslations };
