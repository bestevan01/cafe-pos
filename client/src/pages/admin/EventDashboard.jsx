import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import { displayMenuName } from '../../i18n/menuNames';
import i18n from '../../i18n';
import { formatWon } from '../../i18n/format';
import AdminUserMenu from '../../components/AdminUserMenu';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import { useNotification } from '../../hooks/useNotification';
import TranslationInputs from '../../components/TranslationInputs';
import { displayName } from '../../i18n/contentNames';

/**
 * @param {object} props
 * @param {() => void} props.onBack
 */
function EventDashboard({ onBack }) {
    const { t } = useTranslation('admin');
    const { notify, confirm } = useNotification();
    // ---------------------------------------------------------
    // [1] 상태 관리
    // ---------------------------------------------------------
    const [events, setEvents] = useState(/** @type {import('../../types').CafeEvent[]} */ ([]));
    // 🌟 판매 중인 메뉴 목록 저장
    const [menuList, setMenuList] = useState(/** @type {import('../../types').Menu[]} */ ([]));

    const [newEventName, setNewEventName] = useState('');
    const [newNameEn, setNewNameEn] = useState('');
    const [newNameVi, setNewNameVi] = useState('');
    const [showTranslations, setShowTranslations] = useState(false);
    const [newEventType, setNewEventType] = useState('free');
    const [newDiscountAmount, setNewDiscountAmount] = useState('');

    // 하루 한정 수량 상태
    const [hasDailyLimit, setHasDailyLimit] = useState(false);
    const [dailyLimitQty, setDailyLimitQty] = useState('');

    // 🌟 특정 메뉴 적용 상태
    const [hasTargetMenu, setHasTargetMenu] = useState(false);
    const [selectedMenus, setSelectedMenus] = useState(/** @type {string[]} */ ([]));

    const getAuthHeader = () => ({
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
    });

    // ---------------------------------------------------------
    // [2] 초기화 (데이터 불러오기)
    // ---------------------------------------------------------
    const fetchEvents = useCallback(async () => {
        try {
            const res = await axios.get('/api/events', getAuthHeader());
            setEvents(res.data);
        } catch {
            notify(i18n.t('admin:events.loadFailed'), {
                icon: '⚠️',
                dedupeKey: 'load-event',
            });
        }
    }, [notify]);

    const fetchMenus = useCallback(async () => {
        try {
            const res = await axios.get('/api/menu', getAuthHeader());
            setMenuList(res.data);
        } catch {
            notify(i18n.t('admin:events.loadFailed'), {
                icon: '⚠️',
                dedupeKey: 'load-event',
            });
        }
    }, [notify]);

    useEffect(() => {
        // fetchEvents/fetchMenus는 useCallback으로 메모이즈된 비동기 함수라 setState가 await 이후에만 일어남(effect 본문에서 동기 호출 아님) — 규칙 오탐.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void fetchEvents();
        void fetchMenus();
    }, [fetchEvents, fetchMenus]);

    // ---------------------------------------------------------
    // [3] 핸들러 함수
    // ---------------------------------------------------------

    // 🌟 메뉴 버튼 클릭 시 선택/해제 토글
    /** @param {string} menuName */
    const handleMenuSelect = (menuName) => {
        if (selectedMenus.includes(menuName)) {
            setSelectedMenus(selectedMenus.filter((name) => name !== menuName));
        } else {
            setSelectedMenus([...selectedMenus, menuName]);
        }
    };

    const handleAddEvent = async () => {
        if (!newEventName.trim()) return notify(t('events.nameRequired'), { icon: '⚠️' });
        if (newEventType === 'discount' && (!newDiscountAmount || Number(newDiscountAmount) <= 0)) {
            return notify(t('events.discountInvalid'), { icon: '⚠️' });
        }
        if (hasDailyLimit && (!dailyLimitQty || Number(dailyLimitQty) <= 0)) {
            return notify(t('events.limitInvalid'), { icon: '⚠️' });
        }
        if (hasTargetMenu && selectedMenus.length === 0) {
            return notify(t('events.menuRequired'), { icon: '⚠️' });
        }

        const newEventData = {
            name: newEventName,
            name_en: newNameEn,
            name_vi: newNameVi,
            type: newEventType,
            discount_amount: newEventType === 'free' ? 0 : Number(newDiscountAmount),
            daily_limit: hasDailyLimit ? Number(dailyLimitQty) : null,
            target_menus: hasTargetMenu ? JSON.stringify(selectedMenus) : 'all',
            is_active: false,
        };

        try {
            const res = await axios.post('/api/events', newEventData, getAuthHeader());
            if (res.data.success) {
                await fetchEvents();
                setNewEventName('');
                setNewNameEn('');
                setNewNameVi('');
                setShowTranslations(false);
                setNewDiscountAmount('');
                setHasDailyLimit(false);
                setDailyLimitQty('');
                setHasTargetMenu(false);
                setSelectedMenus([]); // 폼 초기화
            }
        } catch {
            notify(t('events.addFailed'), { icon: '⚠️' });
        }
    };

    /** @param {string} id */
    const toggleEventStatus = async (id) => {
        const targetEvent = events.find((ev) => ev.id === id);
        if (!targetEvent) return;
        try {
            await axios.patch(`/api/events/${id}/toggle`, { is_active: !targetEvent.is_active }, getAuthHeader());
            await fetchEvents();
        } catch {
            notify(t('events.statusFailed'), { icon: '⚠️' });
        }
    };

    /** 이벤트 이름의 번역 저장. @param {string} id @param {{en?: string, vi?: string}} patch */
    const saveTranslation = async (id, patch) => {
        try {
            await axios.patch(
                `/api/events/${id}/translations`,
                { name_en: patch.en, name_vi: patch.vi },
                getAuthHeader(),
            );
            await fetchEvents();
        } catch {
            notify(i18n.t('common:translations.saveFailed'), { icon: '⚠️' });
        }
    };

    /** @param {string} id */
    const handleDelete = async (id) => {
        if (
            !(await confirm(t('events.deleteConfirm'), {
                title: t('events.deleteTitle'),
                confirmText: t('events.delete'),
                danger: true,
            }))
        )
            return;
        try {
            await axios.delete(`/api/events/${id}`, getAuthHeader());
            await fetchEvents();
        } catch {
            notify(t('events.deleteFailed'), { icon: '⚠️' });
        }
    };

    // 리스트 화면에 보여줄 메뉴 이름 요약 함수
    /** @param {string} target_menus */
    const renderTargetMenus = (target_menus) => {
        if (!target_menus || target_menus === 'all') return t('events.allMenus');
        try {
            const parsed = JSON.parse(target_menus);
            if (parsed.length > 2)
                return t('events.moreMenus', {
                    first: displayMenuName(parsed[0]),
                    second: displayMenuName(parsed[1]),
                    count: parsed.length - 2,
                });
            return parsed.map(displayMenuName).join(', ');
        } catch {
            return target_menus;
        }
    };

    // ---------------------------------------------------------
    // [4] 렌더링
    // ---------------------------------------------------------
    return (
        <div className="event-dashboard-container">
            <style>
                {`
                .event-dashboard-container { padding: 20px; background-color: var(--bg-color); min-height: 100dvh; box-sizing: border-box; transition: background-color 0.3s ease, color 0.3s ease; }
                .header-bar { display: flex; align-items: center; justify-content: space-between; margin-bottom: 30px; }
                /* 내용이 길어져도 뒤로/제목/테마 버튼은 항상 닿을 수 있게 상단 고정.
                   컨테이너 좌우 패딩을 음수 마진으로 상쇄해 배경이 화면 폭을 채운다. */
                .header-bar {
                    position: sticky; top: 0; z-index: 30;
                    margin: -20px -20px 20px -20px; padding: 12px 20px;
                    background: var(--bg-color, #f4f6f8);
                    border-bottom: 1px solid var(--border-color, rgba(0,0,0,.08));
                }
                .header-left { display: flex; align-items: center; gap: 15px; }

                .add-event-card { margin-bottom: 30px; } /* 카드 외형은 공용 <Card>가 담당 */
                .form-row { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 15px; }
                
                .form-input { flex: 1; min-width: 200px; padding: 12px; border-radius: var(--radius-md); border: 1px solid var(--border-color); background-color: var(--bg-color); color: var(--text-primary); font-size: 1rem; box-sizing: border-box; transition: background-color 0.3s ease, border-color 0.3s ease; }
                .form-select { flex: 0 1 220px; padding: 12px; border-radius: var(--radius-md); border: 1px solid var(--border-color); background-color: var(--bg-color); color: var(--text-primary); font-size: 1rem; box-sizing: border-box; transition: background-color 0.3s ease, color 0.3s ease, border-color 0.3s ease; }
                
                .checkbox-label { display: flex; align-items: center; gap: 8px; cursor: pointer; color: var(--text-primary); font-weight: bold; font-size: 0.95rem; margin: 0; }
                

                /* 🌟 메뉴 선택 뱃지 스타일 */
                .menu-pill-box { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; padding: 15px; background-color: var(--bg-color); border-radius: var(--radius-md); border: 1px dashed var(--border-color); width: 100%; box-sizing: border-box; animation: slideDown 0.2s ease-out; }
                @keyframes slideDown { from { opacity: 0; transform: translateY(-5px); } to { opacity: 1; transform: translateY(0); } }
                
                .menu-pill { padding: 8px 12px; border: 1px solid var(--border-color); border-radius: 20px; background-color: var(--card-bg); color: var(--text-secondary); cursor: pointer; font-size: 0.9rem; transition: all 0.2s ease; user-select: none; }
                .menu-pill.selected { background-color: var(--accent-bg); border-color: var(--accent); color: var(--accent); font-weight: bold; }

                /* 이벤트 리스트 */
                .event-list { display: flex; flex-direction: column; gap: 15px; }
                .event-item { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 15px; padding: 20px; background-color: var(--card-bg); border-radius: var(--radius-lg); border: 1px solid var(--border-color); box-shadow: 0 2px 8px rgba(0,0,0,0.03); transition: background-color 0.3s ease, border-color 0.3s ease; }
                .event-info { display: flex; flex-direction: column; gap: 8px; }
                .event-name { font-size: 1.25rem; font-weight: bold; color: var(--text-primary); display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
                .event-desc { font-size: 0.95rem; color: var(--text-secondary); }
                
                .badge { padding: 4px 8px; border-radius: 4px; font-size: 0.8rem; font-weight: bold; vertical-align: middle; }
                .badge-free { background-color: var(--accent-bg); color: var(--accent); border: 1px solid var(--accent); }
                .badge-discount { background-color: var(--warning-bg); color: var(--warning); border: 1px solid var(--warning); }
                .badge-target { background-color: var(--bg-color); color: var(--text-primary); border: 1px solid var(--border-color); }

                .action-buttons { display: flex; gap: 10px; align-items: center; }
                .btn-toggle { padding: 8px 15px; border: none; border-radius: 20px; font-weight: bold; cursor: pointer; color: white; transition: background-color 0.2s, transform 0.1s; }
                .btn-toggle.active { background-color: var(--success); }
                .btn-toggle.inactive { background-color: var(--neutral); }
                .tr-toggle { display: flex; justify-content: space-between; align-items: center; width: 100%; padding: 8px 4px; margin-bottom: 8px; background: none; border: none; border-bottom: 1px dashed var(--border-color, #ccc); color: var(--text-secondary); font-size: 0.85rem; font-weight: 700; cursor: pointer; }
                .tr-fields { flex-direction: column; padding-bottom: 12px; border-bottom: 1px dashed var(--border-color, #ccc); }
                .tr-fields .form-input { flex: none; width: 100%; box-sizing: border-box; }
                .event-item .action-buttons { flex-wrap: wrap; justify-content: flex-end; }
                .btn-toggle:active { transform: scale(0.95); }

                @media (max-width: 768px) {
                    .header-bar { margin: -20px -20px 16px -20px; padding: 10px 20px; gap: 8px; }
                    .header-left { min-width: 0; gap: 10px; }
                    .event-item { flex-direction: column; align-items: flex-start; }
                    .action-buttons { width: 100%; justify-content: flex-end; margin-top: 10px; flex-wrap: wrap; }
                    .form-row { flex-direction: column; align-items: stretch !important; height: auto !important; min-height: auto !important; }
                    .form-select, .form-input { flex: none !important; width: 100% !important; margin-bottom: 5px; }
                    .btn-add { width: 100%; margin-left: 0; margin-top: 5px; }
                    .checkbox-label { margin-bottom: 5px; }
                }
                `}
            </style>

            <div className="header-bar">
                <div className="header-left">
                    <Button variant="neutral" icon="⬅" onClick={onBack}>
                        {t('events.back')}
                    </Button>
                    <h1 className="admin-page-title">{t('events.title')}</h1>
                </div>
                <AdminUserMenu />
            </div>

            <Card className="add-event-card">
                <h3 style={{ marginTop: 0, marginBottom: '15px', color: 'var(--text-primary)' }}>
                    {t('events.newTitle')}
                </h3>
                <div className="form-row">
                    <input
                        type="text"
                        className="form-input"
                        placeholder={t('events.namePlaceholder')}
                        value={newEventName}
                        onChange={(e) => setNewEventName(e.target.value)}
                    />
                    <select
                        className="form-select"
                        value={newEventType}
                        onChange={(e) => setNewEventType(e.target.value)}
                    >
                        <option value="free">{t('events.typeFree')}</option>
                        <option value="discount">{t('events.typeDiscount')}</option>
                    </select>
                    {newEventType === 'discount' && (
                        <input
                            type="number"
                            className="form-input"
                            style={{ flex: '0 1 120px' }}
                            placeholder={t('events.discountPlaceholder')}
                            value={newDiscountAmount}
                            onChange={(e) => setNewDiscountAmount(e.target.value)}
                        />
                    )}
                </div>

                <button
                    type="button"
                    className="tr-toggle"
                    aria-expanded={showTranslations}
                    onClick={() => setShowTranslations((v) => !v)}
                >
                    <span>{t('menu.translationsToggle')}</span>
                    <span aria-hidden="true">{showTranslations ? '▲' : '▼'}</span>
                </button>
                {showTranslations && (
                    <div className="form-row tr-fields">
                        <input
                            type="text"
                            className="form-input"
                            placeholder={t('menu.nameEnPlaceholder')}
                            value={newNameEn}
                            maxLength={255}
                            onChange={(e) => setNewNameEn(e.target.value)}
                        />
                        <input
                            type="text"
                            className="form-input"
                            placeholder={t('menu.nameViPlaceholder')}
                            value={newNameVi}
                            maxLength={255}
                            onChange={(e) => setNewNameVi(e.target.value)}
                        />
                    </div>
                )}

                {/* 🌟 특정 메뉴만 적용 체크박스 및 메뉴 선택 창 */}
                <div className="form-row" style={{ marginBottom: hasTargetMenu ? '5px' : '15px' }}>
                    <label className="checkbox-label" style={{ marginBottom: 0 }}>
                        <input
                            type="checkbox"
                            checked={hasTargetMenu}
                            onChange={(e) => setHasTargetMenu(e.target.checked)}
                            style={{ width: '18px', height: '18px' }}
                        />
                        {t('events.onlySome')}
                    </label>
                </div>
                {hasTargetMenu && (
                    <div className="form-row">
                        <div className="menu-pill-box">
                            {menuList.length === 0 ? (
                                <span style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
                                    {t('events.menusLoading')}
                                </span>
                            ) : null}
                            {menuList.map((menu) => (
                                <div
                                    key={menu.id}
                                    className={`menu-pill ${selectedMenus.includes(menu.name) ? 'selected' : ''}`}
                                    onClick={() => handleMenuSelect(menu.name)}
                                >
                                    {selectedMenus.includes(menu.name) ? '✓ ' : '+ '}
                                    {displayMenuName(menu.name)}
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* 수량 제한 체크박스 및 등록 버튼 */}
                <div
                    className="form-row"
                    style={{
                        marginBottom: 0,
                        minHeight: '46px',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        marginTop: '10px',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                        <label className="checkbox-label" style={{ marginBottom: 0 }}>
                            <input
                                type="checkbox"
                                checked={hasDailyLimit}
                                onChange={(e) => setHasDailyLimit(e.target.checked)}
                                style={{ width: '18px', height: '18px' }}
                            />
                            {t('events.dailyLimit')}
                        </label>
                        {hasDailyLimit && (
                            <input
                                type="number"
                                className="form-input"
                                style={{ flex: '0 1 150px' }}
                                placeholder={t('events.limitPlaceholder')}
                                value={dailyLimitQty}
                                onChange={(e) => setDailyLimitQty(e.target.value)}
                            />
                        )}
                    </div>
                    <Button onClick={handleAddEvent}>{t('events.register')}</Button>
                </div>
            </Card>

            <div className="event-list">
                {events.length === 0 ? (
                    <p style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '30px' }}>
                        {t('events.empty')}
                    </p>
                ) : (
                    events.map((ev) => (
                        <div key={ev.id} className="event-item">
                            <div className="event-info">
                                <div className="event-name">
                                    {displayName('event', ev.name)}
                                    <span className={`badge ${ev.type === 'free' ? 'badge-free' : 'badge-discount'}`}>
                                        {ev.type === 'free'
                                            ? t('events.badgeFree')
                                            : t('events.badgeDiscount', { amount: formatWon(ev.discount_amount) })}
                                    </span>
                                    {ev.daily_limit && (
                                        <span
                                            className="badge"
                                            style={{
                                                backgroundColor: 'var(--danger-bg)',
                                                color: 'var(--danger)',
                                                border: '1px solid var(--danger)',
                                            }}
                                        >
                                            {t('events.limitBadge', { count: ev.daily_limit })}
                                        </span>
                                    )}
                                    <span className="badge badge-target">🎯 {renderTargetMenus(ev.target_menus)}</span>
                                </div>
                                <div className="event-desc">
                                    {ev.type === 'free'
                                        ? t('events.descFree')
                                        : t('events.descDiscount', { amount: formatWon(ev.discount_amount) })}
                                </div>
                            </div>

                            <div className="action-buttons">
                                <TranslationInputs
                                    name={ev.name}
                                    en={ev.name_en}
                                    vi={ev.name_vi}
                                    maxLength={255}
                                    onSave={(patch) => void saveTranslation(ev.id, patch)}
                                />
                                <button
                                    onClick={() => toggleEventStatus(ev.id)}
                                    className={`btn-toggle ${ev.is_active ? 'active' : 'inactive'}`}
                                >
                                    {ev.is_active ? t('events.visible') : t('events.hidden')}
                                </button>
                                <Button variant="danger" size="sm" onClick={() => handleDelete(ev.id)}>
                                    {t('events.delete')}
                                </Button>
                            </div>
                        </div>
                    ))
                )}
            </div>
        </div>
    );
}

export default EventDashboard;
