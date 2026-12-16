import { useState } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * 목록 한 줄에 붙는 '다른 언어 이름' 입력. 평소에는 🌐 EN VI 버튼만 보이고, 누르면 칸이 펼쳐진다.
 * 칸을 벗어날 때 바뀐 값만 저장한다(항목 문구의 자동 저장과 같다).
 *
 * @param {object} props
 * @param {string} props.name        한국어 이름(접근성 문구용)
 * @param {string|null|undefined} props.en
 * @param {string|null|undefined} props.vi
 * @param {(patch: {en?: string, vi?: string}) => void} props.onSave
 * @param {number} [props.maxLength]
 * @param {boolean} [props.compact]  좁은 칸: 안내 문구를 언어 이름만 보인다
 */
function TranslationInputs({ name, en, vi, onSave, maxLength = 100, compact = false }) {
    const { t } = useTranslation('common');
    const [open, setOpen] = useState(false);
    const values = { en: en ?? '', vi: vi ?? '' };

    return (
        <>
            <button
                type="button"
                className="ti-toggle"
                aria-expanded={open}
                aria-label={t('translations.aria', { name })}
                title={t('translations.toggle')}
                onClick={() => setOpen((v) => !v)}
            >
                🌐
                <span className={values.en ? 'on' : ''}>EN</span>
                <span className={values.vi ? 'on' : ''}>VI</span>
            </button>
            {open && (
                <div className="ti-panel">
                    {
                        /** @type {const} */ (['en', 'vi']).map((lang) => (
                            <input
                                // 저장 뒤 다시 불러온 값이 반영되도록 값이 바뀌면 새로 그린다.
                                key={`${lang}-${values[lang]}`}
                                className="ti-input"
                                defaultValue={values[lang]}
                                maxLength={maxLength}
                                placeholder={t(`translations.${lang}${compact ? 'Short' : ''}`)}
                                aria-label={`${name} — ${t(`translations.${lang}`)}`}
                                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                                onBlur={(e) => {
                                    const next = e.target.value.trim();
                                    if (next !== values[lang]) onSave({ [lang]: next });
                                }}
                            />
                        ))
                    }
                </div>
            )}
        </>
    );
}

export default TranslationInputs;
