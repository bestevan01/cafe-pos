import { useTranslation } from 'react-i18next';
import { LANGUAGES } from '../i18n/languages';
import { useLanguage } from '../hooks/useLanguage';

/**
 * 이름 드롭다운의 '언어' 항목. 테마 변경과 같은 모양의 옆으로 펼쳐지는 하위 메뉴다.
 * 캐셔·주방 화면 드롭다운(App.jsx)과 관리자 화면 드롭다운(AdminUserMenu)이 함께 쓴다.
 * 열고 닫는 상태는 호출하는 쪽이 갖는다 — 테마 하위 메뉴와 동시에 열리지 않게 묶어야 해서다.
 *
 * @param {object} props
 * @param {boolean} props.open
 * @param {() => void} props.onToggle
 */
export default function LanguageSubmenu({ open, onToggle }) {
    const { t } = useTranslation('common');
    const { language, saveLanguage } = useLanguage();

    return (
        <div className="dropdown-theme-wrap">
            <button className="dropdown-item dropdown-theme-toggle" onClick={onToggle}>
                <span>🌐 {t('language.menu')}</span>
                <span className="dropdown-sub-arrow">‹</span>
            </button>
            {open && (
                <div className="dropdown-submenu" role="menu" aria-label={t('language.title')}>
                    {LANGUAGES.map((l) => (
                        <button
                            key={l.code}
                            role="menuitemradio"
                            aria-checked={l.code === language}
                            className={`dropdown-item ${l.code === language ? 'active' : ''}`}
                            onClick={() => void saveLanguage(l.code)}
                        >
                            {l.flag} {l.label}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
