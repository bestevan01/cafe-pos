import { useState, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n';
import { HYGIENE_CATEGORIES, hygieneCategoryLabel } from '../../utils/hygieneCategories';
import StatsLayout from '../../components/stats/StatsLayout';
import StatCard from '../../components/stats/StatCard';
import Button from '../../components/ui/Button';
import AdminUserMenu from '../../components/AdminUserMenu';
import { useNotification } from '../../hooks/useNotification';
import { useDragSort } from '../../hooks/useDragSort';
import SlotSchedule from '../../components/SlotSchedule';
import HygieneGuideEditor from '../../components/HygieneGuideEditor';
import TranslationInputs from '../../components/TranslationInputs';
import { displayName } from '../../i18n/contentNames';

// axios에 전역 인증 인터셉터가 없어 호출마다 헤더를 붙인다(다른 관리자 화면과 동일).
// 컴포넌트 밖에 두는 이유: 안에 두면 매 렌더마다 새 함수가 되어 useCallback 의존성이 흔들린다.
const authCfg = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });

const CATEGORIES = HYGIENE_CATEGORIES;

/**
 * 위생 점검 설정 화면 (관리자 전용) — 체크리스트 항목, 점검 회차, 점검 안내 문구.
 *
 * ── 체크리스트 항목 ──
 *
 * 직원이 매일 점검할 문구를 관리자가 직접 만든다.
 * 삭제는 소프트 삭제(은퇴)다 — 지난 기록에서 이 항목의 추이를 계속 볼 수 있어야 하기 때문.
 * 문구를 고쳐도 이미 제출된 기록은 바뀌지 않는다(제출 시점 문구가 기록에 복사돼 있다).
 *
 * @param {object} props
 * @param {() => void} props.onBack
 */
function HygieneItems({ onBack }) {
    const { t } = useTranslation('hygiene');
    const [items, setItems] = useState(/** @type {any[]} */ ([]));
    const [loading, setLoading] = useState(true);
    const [draft, setDraft] = useState({ label: '', category: CATEGORIES[0] });
    const { notify, confirm } = useNotification();

    // 드래그 중에는 최신 items를 클로저가 아니라 ref로 읽는다(포인터 이벤트가 렌더보다 자주 온다).
    const itemsRef = useRef(items);
    useEffect(() => {
        itemsRef.current = items;
    }, [items]);
    // effect가 dragId에만 의존하도록 saveOrder는 항상 최신값을 ref로 읽는다.
    const saveOrderRef = useRef(/** @type {(next: any[]) => void} */ (() => {}));

    // 끌어서 순서 바꾸기. 뜨는 행·부드러운 밀림·자동 스크롤은 전부 훅이 담당한다.
    // 메뉴 관리와 같은 훅을 써서 두 화면의 조작감을 맞춘다.
    const { dragId, dragStart } = useDragSort({
        onReorder: (from, to) =>
            setItems((prev) => {
                const act = prev.filter((i) => i.is_active);
                const ret = prev.filter((i) => !i.is_active);
                const [moved] = act.splice(from, 1);
                act.splice(to, 0, moved);
                return [...act, ...ret];
            }),
        onCommit: () => saveOrderRef.current(itemsRef.current.filter((i) => i.is_active)),
    });

    const load = useCallback(async () => {
        try {
            const res = await axios.get('/api/admin/hygiene/items', authCfg());
            setItems(res.data);
        } catch {
            notify(i18n.t('hygiene:items.loadFailed'), { icon: '⚠️' });
        } finally {
            setLoading(false);
        }
    }, [notify]);

    useEffect(() => {
        // load는 useCallback으로 메모이즈된 비동기 함수라 setState가 await 이후에만 일어남
        // (effect 본문에서 동기 호출이 아니다) — 규칙 오탐. UsersDashboard와 동일한 처리.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void load();
    }, [load]);

    const active = items.filter((i) => i.is_active);
    const retired = items.filter((i) => !i.is_active);

    // 화면에 표시된 순서 그대로 서버에 넘겨 sort_order를 다시 매긴다.
    /** 화면에 보이는 순서 그대로 서버에 넘긴다. 화면 반영은 드래그 중에 이미 끝나 있다. */
    /** @param {any[]} next */
    const saveOrder = async (next) => {
        try {
            await axios.put('/api/admin/hygiene/items/order', { ids: next.map((i) => i.id) }, authCfg());
        } catch {
            notify(t('items.orderFailed'), { icon: '⚠️' });
            load();
        }
    };

    // 렌더마다 최신 saveOrder를 ref에 담아 둔다(드래그 effect가 옛 클로저를 붙잡지 않도록).
    useEffect(() => {
        saveOrderRef.current = saveOrder;
    });

    /** @param {number} id @param {'label'|'category'} field @param {string} value */
    const editField = (id, field, value) => {
        setItems(items.map((i) => (i.id === id ? { ...i, [field]: value } : i)));
    };

    /** 값이 실제로 바뀌었을 때만 저장한다(칸을 그냥 지나가도 매번 PATCH가 나가는 것을 막는다). */
    /** @param {any} item @param {'label'|'category'} field */
    const saveField = async (item, field) => {
        const value = String(item[field] ?? '').trim();
        if (!value && field === 'label') {
            notify(t('items.labelEmpty'), { icon: '⚠️' });
            return load();
        }
        try {
            await axios.patch(`/api/admin/hygiene/items/${item.id}`, { [field]: value }, authCfg());
        } catch {
            notify(t('items.saveFailed'), { icon: '⚠️' });
            load();
        }
    };

    /** 번역 저장. 화면을 먼저 바꾸고 실패하면 다시 불러온다. @param {any} item @param {{en?: string, vi?: string}} patch */
    const saveTranslation = async (item, patch) => {
        const body = {
            ...(patch.en === undefined ? {} : { label_en: patch.en }),
            ...(patch.vi === undefined ? {} : { label_vi: patch.vi }),
        };
        setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, ...body } : i)));
        try {
            await axios.patch(`/api/admin/hygiene/items/${item.id}`, body, authCfg());
        } catch {
            notify(t('items.saveFailed'), { icon: '⚠️' });
            load();
        }
    };

    const addItem = async () => {
        const label = draft.label.trim();
        if (!label) return notify(t('items.labelRequired'), { icon: '⚠️' });
        try {
            await axios.post('/api/admin/hygiene/items', { label, category: draft.category }, authCfg());
            setDraft({ label: '', category: draft.category }); // 분류는 남겨둔다 — 같은 묶음을 연달아 넣는 경우가 많다
            load();
        } catch {
            notify(t('items.addFailed'), { icon: '⚠️' });
        }
    };

    /** @param {any} item */
    const retire = async (item) => {
        const ok = await confirm(t('items.retireConfirm', { label: displayName('hygieneItem', item.label) }), {
            title: t('items.retireTitle'),
            confirmText: t('items.retire'),
            danger: true,
        });
        if (!ok) return;
        try {
            await axios.delete(`/api/admin/hygiene/items/${item.id}`, authCfg());
            load();
        } catch {
            notify(t('items.retireFailed'), { icon: '⚠️' });
        }
    };

    /** @param {any} item */
    const restore = async (item) => {
        try {
            await axios.patch(`/api/admin/hygiene/items/${item.id}`, { is_active: true }, authCfg());
            load();
        } catch {
            notify(t('items.restoreFailed'), { icon: '⚠️' });
        }
    };

    return (
        <StatsLayout title={t('items.title')} onBack={onBack} actions={<AdminUserMenu />}>
            <style>{`
                .hyg-row { display: grid; grid-template-columns: 26px max-content minmax(0, 1fr) auto auto; gap: 10px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--border-color, #eee); background: var(--card-bg, #fff); }
                /* 잡은 행은 공중에 뜬 것처럼 보여야 어디로 가고 있는지 눈으로 쫓을 수 있다.
                   변형(translateY)은 훅이 직접 넣는다 — position/z-index가 있어야 다른 행 위로 올라온다. */
                .hyg-row.dragging {
                    position: relative; z-index: 5;
                    box-shadow: 0 8px 20px rgba(0,0,0,.18);
                    border-radius: 8px;
                    cursor: grabbing;
                }
                /* touch-action: none이 없으면 터치 드래그가 페이지 스크롤에 먹힌다. */
                .hyg-grip { touch-action: none; cursor: grab; user-select: none; text-align: center; color: var(--text-secondary, #bbb); font-size: 1rem; line-height: 1; padding: 6px 0; }
                .hyg-grip:active { cursor: grabbing; }
                .hyg-row:last-child { border-bottom: none; }
                /* input과 select의 브라우저 기본 높이가 달라, height로 고정하고 폰트를 상속시킨다. */
                .hyg-input { height: 34px; padding: 0 10px; font-family: inherit; font-size: .92rem; line-height: normal; border: 1px solid var(--border-color, #ddd); border-radius: 8px; background: var(--bg-color, #fff); color: var(--text-primary, #222); box-sizing: border-box; width: 100%; }
                select.hyg-input { width: auto; min-width: 108px; }
                .hyg-actions { display: flex; gap: 4px; align-items: center; }
                /* 추가 줄은 목록 행이 아니라 입력 폼이다. 위 행들의 손잡이 열에 맞추려고 왼쪽을 비워두면
                   빈 공간만 남고 입력칸이 좁아진다. 점선으로 이미 구분되니 열을 맞추지 않는다. */
                .hyg-add { display: grid; grid-template-columns: max-content minmax(0, 1fr) auto; gap: 10px; align-items: center; margin-top: 14px; padding-top: 14px; border-top: 1px dashed var(--border-color, #ddd); }
                /* 첫 항목을 만들 때는 위에 맞출 목록이 없다. 손잡이 자리를 빼고 왼쪽으로 붙인다. */
                .hyg-retired { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--border-color, #eee); color: var(--text-secondary, #888); }
                .hyg-retired:last-child { border-bottom: none; }
                .hyg-hint { color: var(--text-secondary, #999); font-size: .85rem; line-height: 1.6; margin: 14px 0 0; }
                .hyg-empty { text-align: center; padding: 26px 0; }
                .hyg-empty p { color: var(--text-secondary, #888); margin: 0 0 16px; line-height: 1.6; }
                @media (max-width: 620px) {
                    /* 좁은 화면에서는 분류·문구를 세로로 쌓고 버튼 줄을 따로 둔다. */
                    .hyg-row { grid-template-columns: 26px minmax(0, 1fr); gap: 6px 10px; }
                    .hyg-add { grid-template-columns: minmax(0, 1fr); gap: 6px; }
                    .hyg-row > select.hyg-input, .hyg-add > select.hyg-input { width: 100%; }
                    .hyg-row > .hyg-grip { grid-row: span 4; align-self: center; }
                    .hyg-actions { justify-content: flex-end; }
                }
            `}</style>

            <StatCard
                title={t('items.checklist')}
                icon="📋"
                wide
                loading={loading}
                subtitle={t('items.activeCount', { count: active.length })}
            >
                {active.length === 0 ? (
                    <div className="hyg-empty">
                        <p>
                            {t('items.empty1')}
                            <br />
                            {t('items.empty2')}
                        </p>
                    </div>
                ) : (
                    <div data-drag-list>
                        {active.map((item, idx) => (
                            <div
                                className={`hyg-row ${dragId === item.id ? 'dragging' : ''}`}
                                key={item.id}
                                data-drag-row
                                data-drag-id={item.id}
                            >
                                <div
                                    className="hyg-grip"
                                    onPointerDown={(e) => dragStart(e, idx, item.id)}
                                    aria-label={t('items.dragAria')}
                                >
                                    ⠿
                                </div>
                                <select
                                    className="hyg-input"
                                    value={item.category}
                                    onChange={(e) => {
                                        editField(item.id, 'category', e.target.value);
                                        saveField({ ...item, category: e.target.value }, 'category');
                                    }}
                                    aria-label={t('items.categoryAria')}
                                >
                                    {CATEGORIES.map((c) => (
                                        <option key={c} value={c}>
                                            {hygieneCategoryLabel(c)}
                                        </option>
                                    ))}
                                </select>
                                <input
                                    className="hyg-input"
                                    value={item.label}
                                    onChange={(e) => editField(item.id, 'label', e.target.value)}
                                    onBlur={() => saveField(item, 'label')}
                                    aria-label={t('items.labelAria')}
                                />
                                <TranslationInputs
                                    name={item.label}
                                    en={item.label_en}
                                    vi={item.label_vi}
                                    maxLength={200}
                                    onSave={(patch) => void saveTranslation(item, patch)}
                                />
                                <div className="hyg-actions">
                                    <Button variant="danger" size="sm" onClick={() => retire(item)}>
                                        {t('items.retire')}
                                    </Button>
                                </div>
                            </div>
                        ))}
                    </div>
                )}

                <div className="hyg-add">
                    <select
                        className="hyg-input"
                        value={draft.category}
                        onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                        aria-label={t('items.categoryAria')}
                    >
                        {CATEGORIES.map((c) => (
                            <option key={c} value={c}>
                                {hygieneCategoryLabel(c)}
                            </option>
                        ))}
                    </select>
                    <input
                        className="hyg-input"
                        placeholder={t('items.labelPlaceholder')}
                        value={draft.label}
                        onChange={(e) => setDraft({ ...draft, label: e.target.value })}
                        onKeyDown={(e) => e.key === 'Enter' && addItem()}
                    />
                    <Button onClick={addItem}>{t('items.add')}</Button>
                </div>

                {active.length > 0 && (
                    <p className="hyg-hint">
                        {t('items.autoSave')} <strong>{t('items.autoSaveStrong')}</strong>
                        {t('items.autoSaveTail')}
                    </p>
                )}
            </StatCard>

            <SlotSchedule
                endpoint="/api/admin/hygiene/slots"
                title={t('items.slotTitle')}
                work={t('items.slotWork')}
                emptyHint={t('items.slotEmptyHint')}
            />

            <HygieneGuideEditor />

            {retired.length > 0 && (
                <StatCard
                    title={t('items.retiredTitle')}
                    icon="🗄️"
                    wide
                    subtitle={t('items.activeCount', { count: retired.length })}
                >
                    {retired.map((item) => (
                        <div className="hyg-retired" key={item.id}>
                            <span>
                                {hygieneCategoryLabel(item.category)} · {displayName('hygieneItem', item.label)}
                            </span>
                            <Button variant="secondary" size="sm" onClick={() => restore(item)}>
                                {t('items.restore')}
                            </Button>
                        </div>
                    ))}
                    <p className="hyg-hint">{t('items.retiredHint')}</p>
                </StatCard>
            )}
        </StatsLayout>
    );
}

export default HygieneItems;
