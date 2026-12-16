// 한국어 원문을 고쳤는데 번역은 예전 그대로일 때 묻는 확인 창.
//
// 번역은 한국어 값과 따로 저장되므로, 한국어만 고치면 영어·베트남어 화면에는 이전 내용이 그대로 보인다.
// 자동으로 지우면 철자만 고친 경우에도 번역을 다시 써야 하므로, 지우지 않고 관리자에게 묻는다.

import i18n from '../i18n';

/**
 * 번역이 있는데 고치지 않은 언어가 있으면 그대로 저장할지 묻는다.
 * @param {(message: string, options: {title?: string, confirmText?: string, cancelText?: string}) => Promise<boolean>} confirm  useNotification().confirm
 * @param {('en'|'vi')[]} langs  번역이 있고 이번에 고치지 않은 언어
 * @returns {Promise<boolean>} true면 그대로 저장한다
 */
export async function confirmStaleTranslations(confirm, langs) {
    if (langs.length === 0) return true;
    const names = langs.map((l) => String(i18n.t(`common:translations.${l}Short`)));
    // 한국어는 Intl이 '영어 및 베트남어'로 이어 딱딱하므로 가운뎃점으로 잇는다.
    const list =
        i18n.language === 'ko'
            ? names.join('·')
            : new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(names);
    return confirm(String(i18n.t('common:translations.staleConfirm', { langs: list })), {
        title: String(i18n.t('common:translations.staleTitle')),
        confirmText: String(i18n.t('common:translations.staleKeep')),
        cancelText: String(i18n.t('common:translations.staleFix')),
    });
}
