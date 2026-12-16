import { useCallback } from 'react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import { applyLanguage } from '../i18n';
import { DEFAULT_LANGUAGE, parseLanguage } from '../i18n/languages';
import { apiErrorMessage } from '../i18n/apiError';
import { useNotification } from './useNotification';

/**
 * 현재 표시 언어와, 사용자가 직접 언어를 바꿀 때 쓰는 saveLanguage.
 *
 * saveLanguage는 '로그인한 사용자가 메뉴에서 고른 경우'용이다. 화면에 바로 적용하고, 계정에 저장해
 * 다른 기기·다음 로그인에서도 같은 언어가 되게 한다(서버가 보내는 푸시 문구도 이 값을 따른다).
 * 로그인·회원가입 화면의 기기 언어 감지는 저장하지 않으므로 이 훅이 아니라 App이 applyLanguage를 부른다.
 */
export function useLanguage() {
    const { i18n, t } = useTranslation('common');
    const { notify } = useNotification();
    const language = parseLanguage(i18n.language) ?? DEFAULT_LANGUAGE;

    const saveLanguage = useCallback(
        /** @param {string} code */
        async (code) => {
            const lng = parseLanguage(code);
            if (!lng) return;
            await applyLanguage(lng); // 저장이 느리거나 실패해도 화면은 바로 바뀐다
            try {
                await axios.patch(
                    '/api/me/language',
                    { language: lng },
                    { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } },
                );
                // 새로고침해도 이 언어로 복원되도록 저장된 사용자 정보에도 반영한다.
                const raw = localStorage.getItem('user');
                if (raw) localStorage.setItem('user', JSON.stringify({ ...JSON.parse(raw), language: lng }));
            } catch (err) {
                notify(apiErrorMessage(err, t('language.saveFailed')), { icon: '⚠️' });
            }
        },
        [notify, t],
    );

    return { language, saveLanguage };
}
