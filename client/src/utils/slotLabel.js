// 회차 이름을 화면 언어로 바꿔 보여 준다.
//
// 회차 이름은 DB에 저장된 값이다(기록에도 그대로 복사된다). 관리자가 직접 지은 이름은 그대로 두고,
// 시각에서 자동으로 붙은 이름('오후 3시')과 코드 fallback('오전', '오후', '조사')만 번역한다.
// 자동 이름 규칙은 서버 utils/slotSchedule.js의 defaultLabel과 같아야 한다.

import i18n from '../i18n';
import { displayName } from '../i18n/contentNames';

/** @param {string} s */
const capitalize = (s) => s.charAt(0).toLocaleUpperCase(i18n.language) + s.slice(1);

/**
 * @param {string|null|undefined} label  저장된 회차 이름
 * @param {string|null|undefined} slotKey  회차 키. 'HHMM'(예: '1500') 또는 fallback 키('am', 'pm', '0000')
 * @returns {string}
 */
export function localizeSlotLabel(label, slotKey) {
    if (!label) return label ?? '';
    // 관리자가 번역을 적어 둔 회차 이름이 있으면 그것을 쓴다.
    const translated = displayName('slot', label);
    if (translated !== label) return translated;
    const key = slotKey ?? '';
    if (/^\d{4}$/.test(key) && key !== '0000') {
        const h = Number(key.slice(0, 2));
        const m = Number(key.slice(2));
        const hour12 = h % 12 === 0 ? 12 : h % 12;
        const ko = `${h < 12 ? '오전' : '오후'} ${hour12}시${m ? ` ${m}분` : ''}`;
        if (label === ko) {
            return i18n.t(m ? 'schedule:slotName.withMinute' : 'schedule:slotName.withHour', {
                // 18시 이후는 저녁(베트남어 'tối'). 한국어·영어는 오후·PM과 같은 값이다.
                half: i18n.t(
                    h < 12 ? 'schedule:slotName.am' : h >= 18 ? 'schedule:slotName.evening' : 'schedule:slotName.pm',
                ),
                hour: hour12,
                // 한국어는 '5분', 그 밖의 언어는 시계 표기라 '05'로 채운다.
                minute: i18n.language.startsWith('ko') ? m : String(m).padStart(2, '0'),
            });
        }
        return label;
    }
    // 단독 표시라 문장 첫머리처럼 대문자로 시작한다(베트남어는 문장 속에서 쓰도록 소문자로 저장돼 있다).
    if (key === 'am' && label === '오전') return capitalize(i18n.t('schedule:slotName.am'));
    if (key === 'pm' && label === '오후') return capitalize(i18n.t('schedule:slotName.pm'));
    if (key === '0000' && label === '조사') return i18n.t('schedule:slotName.fallbackCount');
    return label;
}
