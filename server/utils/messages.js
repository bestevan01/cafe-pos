// 서버가 사용자에게 직접 보내는 문장(푸시·소켓 알림)을 받는 사람의 언어로 만든다.
//
// HTTP 오류는 code만 보내고 클라이언트가 번역하지만(utils/apiError.js), 푸시는 서비스 워커가
// 받아 그대로 띄우므로 서버가 완성된 문장을 보내야 한다. 번역은 server/locales/{언어}.json.
// 없는 키는 한국어로 돌아간다(영어·베트남어는 번역이 채워지는 대로 늘어난다).

const { DEFAULT_LANGUAGE } = require('./languages');

/** @type {Record<string, any>} */
const catalogs = {
    ko: require('../locales/ko.json'),
    en: require('../locales/en.json'),
    vi: require('../locales/vi.json'),
};

/** @param {any} obj @param {string} path */
function lookup(obj, path) {
    let cur = obj;
    for (const part of path.split('.')) {
        if (cur == null || typeof cur !== 'object') return undefined;
        cur = cur[part];
    }
    return typeof cur === 'string' ? cur : undefined;
}

/**
 * @param {string|null|undefined} lang
 * @param {string} key  예: 'alert.inventoryCount.title'
 * @param {Record<string, string|number>} [params]  문장 안의 {{값}}
 */
function tr(lang, key, params = {}) {
    // params.count가 숫자면 그 언어의 복수형 키(key_one, key_other …)를 먼저 찾고, 없으면 key 그대로(한국어·베트남어).
    let template;
    if (typeof params.count === 'number') {
        const suffix = new Intl.PluralRules(lang ?? DEFAULT_LANGUAGE).select(params.count);
        template =
            lookup(catalogs[lang ?? ''], `${key}_${suffix}`) ??
            lookup(catalogs[lang ?? ''], key) ??
            lookup(catalogs[DEFAULT_LANGUAGE], key);
    } else template = lookup(catalogs[lang ?? ''], key) ?? lookup(catalogs[DEFAULT_LANGUAGE], key);
    template = template ?? key;
    return template.replace(/\{\{(\w+)\}\}/g, (_, name) => String(params[name] ?? ''));
}

/**
 * build()가 돌려주는 '아직 번역 전인 문장'. 키와 값만 담고, 받는 사람의 언어로 만드는 일은 render가 한다.
 * @typedef {{key: string, params?: Record<string, string|number|Msg|((lang: string|null|undefined) => string)>}} Msg
 */

/** @param {Msg|string} msg 문자열이면 이미 완성된 문장으로 보고 그대로 둔다 @param {string|null|undefined} lang */
function render(msg, lang) {
    if (typeof msg === 'string') return msg;
    /** @type {Record<string, string|number>} */
    const params = {};
    // 값 자리에 또 다른 Msg(…외 N건)나, 언어를 받아 문자열을 돌려주는 함수(회차 이름)를 넣을 수 있다.
    for (const [name, v] of Object.entries(msg.params ?? {})) {
        params[name] = typeof v === 'function' ? v(lang) : typeof v === 'object' ? render(v, lang) : v;
    }
    return tr(lang, msg.key, params);
}

/**
 * 회차 이름. 관리자가 직접 지은 이름은 그대로 두고, 시각에서 자동으로 붙은 이름('오후 3시')만
 * 받는 사람의 언어로 다시 만든다(utils/slotSchedule.js의 defaultLabel과 같은 규칙).
 * @param {string|null|undefined} lang
 * @param {{label: string, run_at: string, label_en?: string|null, label_vi?: string|null}} slot
 */
function slotLabel(lang, slot) {
    const [h, m] = slot.run_at.split(':').map(Number);
    const ko = defaultLabelKo(h, m);
    // 관리자가 번역을 적어 둔 회차는 그 이름을 쓴다.
    const translated = lang === 'en' ? slot.label_en : lang === 'vi' ? slot.label_vi : null;
    if (translated) return translated;
    if (slot.label !== ko) return slot.label;
    const params = {
        // 18시 이후는 저녁(베트남어 'tối'). 한국어·영어는 오후·PM과 같은 값이다.
        half: tr(lang, h < 12 ? 'time.am' : h >= 18 ? 'time.evening' : 'time.pm'),
        hour: h % 12 === 0 ? 12 : h % 12,
        minute: m,
        minute2: String(m).padStart(2, '0'),
    };
    return tr(lang, m ? 'time.slotMinute' : 'time.slot', params);
}

/** slotSchedule.defaultLabel과 같은 결과(순환 참조를 피하려고 여기서 다시 만든다). */
function defaultLabelKo(/** @type {number} */ h, /** @type {number} */ m) {
    const hour12 = h % 12 === 0 ? 12 : h % 12;
    return `${h < 12 ? '오전' : '오후'} ${hour12}시${m ? ` ${m}분` : ''}`;
}

module.exports = { tr, render, slotLabel };
