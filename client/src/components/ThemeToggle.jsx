import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../hooks/useTheme';

export default function ThemeToggle() {
    const { t } = useTranslation('common');
    const { theme, setTheme } = useTheme(); // 전역 공용 스토어
    const [isOpen, setIsOpen] = useState(false);
    const [menuStyle, setMenuStyle] = useState(
        /** @type {import('react').CSSProperties} */ ({ left: '50%', transform: 'translateX(-50%)' }),
    );
    const dropdownRef = useRef(/** @type {HTMLDivElement|null} */ (null));

    // 1. 드롭다운 외부 클릭 감지 (닫기)
    useEffect(() => {
        /** @param {Event} event */
        function handleClickOutside(event) {
            if (dropdownRef.current && !dropdownRef.current.contains(/** @type {Node} */ (event.target))) {
                setIsOpen(false);
            }
        }

        document.addEventListener('pointerdown', handleClickOutside);
        return () => document.removeEventListener('pointerdown', handleClickOutside);
    }, []);

    // 2. 드롭다운 위치 자동 보정 (화면 이탈 방지)
    useEffect(() => {
        if (isOpen && dropdownRef.current) {
            const rect = dropdownRef.current.getBoundingClientRect();
            const menuWidth = 160;
            const margin = 15;
            const buttonCenter = rect.left + rect.width / 2;

            // 화면 오른쪽을 벗어나는 경우
            if (buttonCenter + menuWidth / 2 > window.innerWidth - margin) {
                setMenuStyle({ right: '0', left: 'auto', transform: 'none' });
            }
            // 화면 왼쪽을 벗어나는 경우
            else if (buttonCenter - menuWidth / 2 < margin) {
                setMenuStyle({ left: '0', right: 'auto', transform: 'none' });
            }
            // 공간이 충분하면 중앙 정렬
            else {
                setMenuStyle({ left: '50%', transform: 'translateX(-50%)' });
            }
        }
    }, [isOpen]);

    const getCurrentIcon = () => {
        if (theme === 'light') return '☀️';
        if (theme === 'dark') return '🌙';
        return '💻';
    };

    return (
        <div className="theme-dropdown-container" ref={dropdownRef}>
            <style>
                {`
                .theme-dropdown-container {
                    position: relative;
                    display: inline-block;
                }
                
                .theme-trigger-btn {
                    background: var(--card-bg, #fff);
                    border: 1px solid var(--border-color, #ccc);
                    border-radius: 50%;
                    width: 36px; height: 36px;
                    display: flex; align-items: center; justify-content: center;
                    font-size: 1.2rem; cursor: pointer;
                    box-shadow: 0 2px 5px rgba(0,0,0,0.1);
                    transition: transform 0.1s, background-color 0.3s;
                    color: var(--text-primary, #333);
                }
                .theme-trigger-btn:active { transform: scale(0.95); }
                
                .theme-menu {
                    position: absolute;
                    top: calc(100% + 10px);
                    background-color: var(--card-bg, #fff);
                    border: 1px solid var(--border-color, #ddd);
                    border-radius: var(--radius-md);
                    box-shadow: 0 5px 15px rgba(0,0,0,0.15);
                    padding: 8px;
                    min-width: 150px;
                    z-index: 10000;
                    display: flex; flex-direction: column; gap: 4px;
                    animation: fadeInDrop 0.15s ease-out forwards;
                }
                
                @keyframes fadeInDrop {
                    from { opacity: 0; margin-top: -10px; }
                    to { opacity: 1; margin-top: 0; }
                }

                .theme-menu-item {
                    background: none; border: none; width: 100%; text-align: left;
                    padding: 10px 12px; 
                    border-radius: var(--radius-sm);
                    cursor: pointer;
                    font-size: 0.95rem; color: var(--text-primary, #333);
                    display: flex; align-items: center; gap: 12px;
                    transition: background-color 0.2s;
                }
                @media (hover: hover) {
                    .theme-menu-item:hover { background-color: var(--bg-color, #f4f6f8); }
                }
                
                .theme-menu-item.active {
                    background-color: rgba(0, 123, 255, 0.1);
                    color: var(--accent); font-weight: bold;
                }
                
                @media (max-width: 768px) {
                    .theme-trigger-btn { width: 32px; height: 32px; font-size: 1rem; }
                    .theme-menu { min-width: 140px; }
                    .theme-menu-item { padding: 8px 10px; font-size: 0.9rem; }
                }
                `}
            </style>

            <button className="theme-trigger-btn" onClick={() => setIsOpen(!isOpen)} title={t('theme.settings')}>
                {getCurrentIcon()}
            </button>

            {isOpen && (
                <div className="theme-menu" style={menuStyle}>
                    <button
                        className={`theme-menu-item ${theme === 'light' ? 'active' : ''}`}
                        onClick={() => setTheme('light')}
                    >
                        <span>☀️</span> {t('theme.light')}
                    </button>
                    <button
                        className={`theme-menu-item ${theme === 'dark' ? 'active' : ''}`}
                        onClick={() => setTheme('dark')}
                    >
                        <span>🌙</span> {t('theme.dark')}
                    </button>
                    <button
                        className={`theme-menu-item ${theme === 'system' ? 'active' : ''}`}
                        onClick={() => setTheme('system')}
                    >
                        <span>💻</span> {t('theme.system')}
                    </button>
                </div>
            )}
        </div>
    );
}
