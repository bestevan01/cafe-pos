import i18n from '../i18n';

// 서버(utils/hygieneCategories.js)의 HYGIENE_CATEGORIES와 같은 목록을 유지한다.
// 자유 입력이면 '냉장·냉동'과 '냉장/냉동'처럼 같은 뜻이 갈려 보고서에서 묶이지 않는다.
//
// DB에는 한국어 값 그대로 저장돼 있다(기존 기록과 서버 검증이 이 값에 묶여 있다). 그래서 값은 바꾸지 않고
// 화면에 보일 때만 번역한다 — 번역 키는 hygiene 네임스페이스의 categories.<저장된 값>이다.
export const HYGIENE_CATEGORIES = ['개인위생', '조리·기구', '냉장·냉동', '매장·홀', '폐기물', '기타'];

/**
 * 저장된 분류 값을 화면에 보일 이름으로 바꾼다. 목록에 없는 값은 그대로 보여준다.
 * @param {string} category
 * @returns {string}
 */
export function hygieneCategoryLabel(category) {
    return i18n.t(`hygiene:categories.${category}`, { defaultValue: category });
}
