import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import axios from 'axios';
import { Trans, useTranslation } from 'react-i18next';
import { displayMenuName } from '../../i18n/menuNames';
import TranslationInputs from '../../components/TranslationInputs';
import i18n from '../../i18n';
import { formatNumber, formatWon } from '../../i18n/format';
import { socket, onResync } from '../../utils/socket';
import AdminUserMenu from '../../components/AdminUserMenu';
import { useNotification } from '../../hooks/useNotification';
import { confirmStaleTranslations } from '../../utils/staleTranslations';
import { useAdminView } from '../../hooks/useAdminView';
import StatsLayout from '../../components/stats/StatsLayout';
import StatCard from '../../components/stats/StatCard';
import BarList from '../../components/stats/BarList';
import Button from '../../components/ui/Button';

const UNITS = ['g', 'ml', '개'];
const CATEGORIES = ['식재료', '부자재']; // 부자재 = 컵/빨대/뚜껑 등 포장재
/** @param {number|string} n */
const won = (n) => formatNumber(Math.round(Number(n) || 0));
/** 금액 표기(원). @param {number|string} n */
const wonText = (n) => formatWon(Math.round(Number(n) || 0));
/** 저장된 분류 값(한국어)을 화면 이름으로. @param {string} c */
const catLabel = (c) => i18n.t(`admin:cost.cat.${c}`, { defaultValue: c });
/** @param {import('../../types').Ingredient} ing */
const catOf = (ing) => (CATEGORIES.includes(ing.category) ? ing.category : '식재료');
/** @param {string} u */
const unitLabel = (u) => (u === 'ea' || u === '개' ? i18n.t('admin:cost.unitEa') : u); // 레거시 'ea' 표시 보정
// 단위당 원가(원/단위). 구매 용량 0 이하이면 0.
/** @param {import('../../types').Ingredient} ing */
const unitCostOf = (ing) => {
    const amount = Number(ing.purchase_amount);
    return amount > 0 ? Number(ing.purchase_price) / amount : 0;
};

/**
 * 지금 화면 언어의 원재료 이름. 번역이 없으면 한국어.
 * 원재료는 이 관리자 화면에만 나와서 /api/translations 사전에는 넣지 않는다.
 * @param {import('../../types').Ingredient} ing
 */
const ingredientName = (ing) => {
    const lang = i18n.resolvedLanguage;
    return (lang === 'en' ? ing.name_en : lang === 'vi' ? ing.name_vi : null) || ing.name;
};

/**
 * @param {object} props
 * @param {() => void} props.onBack
 */
function CostAnalysis({ onBack }) {
    const { t } = useTranslation('admin');
    const { notify, confirm } = useNotification();
    const [ingredients, setIngredients] = useState(/** @type {import('../../types').Ingredient[]} */ ([]));
    /** 서버에 저장된 원재료 이름(id → 한국어). 이름을 고쳤는지 알아보는 데 쓴다. */
    const savedNamesRef = useRef(/** @type {Map<number, string>} */ (new Map()));
    const [menus, setMenus] = useState(/** @type {import('../../types').MenuWithRecipe[]} */ ([]));
    const [loading, setLoading] = useState(true);
    const [view, setView] = useAdminView('cost', 'analysis'); // 'analysis'(기본) | 'ingredients' | 'recipes'

    const [selectedMenuId, setSelectedMenuId] = useState(/** @type {string|null} */ (null));
    // {ingredient_id: '값'} — 입력칸 값이라 문자열
    const [draftAmounts, setDraftAmounts] = useState(/** @type {Record<string, string>} */ ({}));
    const [overrideOn, setOverrideOn] = useState(false);
    const [overrideValue, setOverrideValue] = useState('');
    const [newIng, setNewIng] = useState({
        name: '',
        purchase_price: '',
        purchase_amount: '',
        unit: 'g',
        category: '식재료',
        name_en: '',
        name_vi: '',
    });

    const auth = useMemo(() => ({ headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } }), []);

    const fetchAll = useCallback(async () => {
        try {
            const [ingRes, recRes] = await Promise.all([
                axios.get('/api/admin/ingredients', auth),
                axios.get('/api/admin/recipes', auth),
            ]);
            setIngredients(ingRes.data);
            savedNamesRef.current = new Map(ingRes.data.map((/** @type {any} */ i) => [i.id, i.name]));
            setMenus(recRes.data);
        } catch (/** @type {any} */ err) {
            console.error(err);
            notify(i18n.t('admin:cost.loadFailed'), { icon: '⚠️' });
        } finally {
            setLoading(false);
        }
    }, [auth, notify]);

    useEffect(() => {
        // fetchAll은 useCallback으로 메모이즈된 비동기 함수라 setState가 await 이후에만 일어남(effect 본문에서 동기 호출 아님) — 규칙 오탐.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void fetchAll();
    }, [fetchAll]);

    // 관리자가 메뉴 가격을 고치면 마진이 달라진다.
    // 원재료 관리·레시피 편집 화면에서는 듣지 않는다 — 입력 도중에 목록이 갈아엎어지면
    // 작성 중이던 내용이 날아간다.
    useEffect(() => {
        if (view !== 'analysis') return undefined;
        const refresh = () => void fetchAll();
        socket.on('menu_updated', refresh);
        // 연결이 끊긴 동안 온 신호는 다시 오지 않는다. 돌아오면 다시 받는다(utils/socket.js).
        const offResync = onResync(refresh);
        return () => {
            offResync();
            socket.off('menu_updated', refresh);
        };
    }, [view, fetchAll]);

    // 단위당 원가 맵 (ingredient_id → 원/단위)
    const unitCostMap = useMemo(() => new Map(ingredients.map((i) => [i.id, unitCostOf(i)])), [ingredients]);

    const recipeCostOf = useCallback(
        /** @param {import('../../types').MenuWithRecipe} menu */
        (menu) =>
            Math.round(
                (menu.items || []).reduce(
                    (s, it) => s + Number(it.amount) * (unitCostMap.get(it.ingredient_id) || 0),
                    0,
                ),
            ),
        [unitCostMap],
    );

    const effectiveCostOf = useCallback(
        /** @param {import('../../types').MenuWithRecipe} menu */
        (menu) => (menu.cost_override != null ? Number(menu.cost_override) : recipeCostOf(menu)),
        [recipeCostOf],
    );

    // ---- 분석 행 (마진 테이블/그래프용) ----
    const analysis = useMemo(
        () =>
            menus.map((m) => {
                const recipeCost = recipeCostOf(m);
                const cost = effectiveCostOf(m);
                const profit = m.price - cost;
                return {
                    ...m,
                    recipeCost,
                    cost,
                    profit,
                    margin: m.price > 0 ? profit / m.price : 0,
                    manual: m.cost_override != null,
                    hasRecipe: (m.items || []).length > 0,
                };
            }),
        [menus, recipeCostOf, effectiveCostOf],
    );

    const profitRanking = useMemo(() => analysis.slice().sort((a, b) => b.profit - a.profit), [analysis]);

    const avgMargin = useMemo(() => {
        const totalPrice = analysis.reduce((s, r) => s + r.price, 0);
        const totalCost = analysis.reduce((s, r) => s + r.cost, 0);
        return totalPrice > 0 ? (totalPrice - totalCost) / totalPrice : 0;
    }, [analysis]);

    // ---- 메뉴 선택 → 레시피 편집 초안 세팅 ----
    /** @param {import('../../types').MenuWithRecipe} menu */
    const selectMenu = (menu) => {
        setSelectedMenuId(menu.menu_id);
        /** @type {Record<string, string>} */
        const draft = {};
        for (const it of menu.items || []) draft[it.ingredient_id] = String(it.amount);
        setDraftAmounts(draft);
        setOverrideOn(menu.cost_override != null);
        setOverrideValue(menu.cost_override != null ? String(menu.cost_override) : '');
    };

    const selectedMenu = menus.find((m) => m.menu_id === selectedMenuId) || null;

    // 편집 중인 레시피의 실시간 원가
    const draftCost = useMemo(
        () => Math.round(ingredients.reduce((s, ing) => s + (Number(draftAmounts[ing.id]) || 0) * unitCostOf(ing), 0)),
        [draftAmounts, ingredients],
    );

    // 분류별 원가 합계 (편집기 하단에 식재료/부자재 분해 표시)
    const draftCostByCat = useMemo(() => {
        /** @type {Record<string, number>} */
        const out = { 식재료: 0, 부자재: 0 };
        for (const ing of ingredients) {
            out[catOf(ing)] += (Number(draftAmounts[ing.id]) || 0) * unitCostOf(ing);
        }
        return { 식재료: Math.round(out['식재료']), 부자재: Math.round(out['부자재']) };
    }, [draftAmounts, ingredients]);

    // 분류별로 묶은 원재료 (비어있는 분류는 제외)
    const ingredientsByCategory = useMemo(
        () =>
            CATEGORIES.map((c) => ({ category: c, items: ingredients.filter((i) => catOf(i) === c) })).filter(
                (g) => g.items.length > 0,
            ),
        [ingredients],
    );

    // ---- 원재료 CRUD ----
    const addIngredient = async () => {
        const { name, purchase_price, purchase_amount, unit } = newIng;
        if (!name.trim() || !(Number(purchase_amount) > 0) || !(Number(purchase_price) >= 0)) {
            notify(t('cost.ingInvalid'), { icon: '⚠️' });
            return;
        }
        try {
            await axios.post(
                '/api/admin/ingredients',
                {
                    name: name.trim(),
                    name_en: newIng.name_en,
                    name_vi: newIng.name_vi,
                    purchase_price: Number(purchase_price),
                    purchase_amount: Number(purchase_amount),
                    unit,
                    category: newIng.category,
                },
                auth,
            );
            setNewIng({
                name: '',
                name_en: '',
                name_vi: '',
                purchase_price: '',
                purchase_amount: '',
                unit: 'g',
                category: newIng.category,
            });
            notify(t('cost.ingAdded'), { icon: '✅' });
            await fetchAll();
        } catch (/** @type {any} */ err) {
            console.error(err);
            notify(t('cost.ingAddFailed'), { icon: '⚠️' });
        }
    };

    // 행 입력값을 로컬에서 즉시 반영
    /**
     * @param {number} id
     * @param {string} field
     * @param {any} value
     */
    const editIngredientField = (id, field, value) => {
        setIngredients((prev) => prev.map((i) => (i.id === id ? { ...i, [field]: value } : i)));
    };

    /** @param {import('../../types').Ingredient} ing */
    const rowValid = (ing) =>
        Boolean(ing.name?.trim()) && Number(ing.purchase_amount) > 0 && Number(ing.purchase_price) >= 0;
    /** @param {import('../../types').Ingredient} ing */
    const rowPayload = (ing) => ({
        name: ing.name.trim(),
        purchase_price: Number(ing.purchase_price),
        purchase_amount: Number(ing.purchase_amount),
        unit: ing.unit,
        category: catOf(ing),
    });
    /** 저장된 한국어 이름과 다른가. @param {import('../../types').Ingredient} ing */
    const nameChanged = (ing) => {
        const before = savedNamesRef.current.get(ing.id);
        return before !== undefined && ing.name.trim() !== before.trim();
    };

    // 행을 서버에 저장 (blur 시)
    /** @param {import('../../types').Ingredient} ing */
    const saveIngredient = async (ing) => {
        if (!rowValid(ing)) {
            notify(t('cost.valueInvalid'), { icon: '⚠️' });
            return;
        }
        // 한국어 이름을 고쳤는데 번역은 예전 그대로면 묻는다. '번역 고치기'를 고르면 저장하지 않고
        // 입력한 이름을 남겨 둔다 — 번역을 저장할 때 함께 저장된다(saveIngredientName).
        if (nameChanged(ing)) {
            const stale = /** @type {const} */ (['en', 'vi']).filter((l) => ing[`name_${l}`]);
            if (!(await confirmStaleTranslations(confirm, [...stale]))) {
                notify(i18n.t('common:translations.staleFixHint'), { icon: '💡' });
                return;
            }
        }
        try {
            await axios.patch(`/api/admin/ingredients/${ing.id}`, rowPayload(ing), auth);
            await fetchAll();
        } catch (/** @type {any} */ err) {
            console.error(err);
            notify(t('cost.ingSaveFailed'), { icon: '⚠️' });
        }
    };

    /**
     * 번역만 따로 저장한다. 행 전체 저장(saveIngredient)에는 번역 칸을 싣지 않는다.
     * @param {number} id
     * @param {{en?: string, vi?: string}} patch
     */
    const saveIngredientName = async (id, patch) => {
        // 고친 한국어 이름이 아직 저장 전이면(번역 확인 창에서 '번역 고치기') 행도 함께 저장한다.
        // 따로 보내면 아래 fetchAll이 입력해 둔 이름을 서버 값으로 덮어 버린다.
        const ing = ingredients.find((i) => i.id === id);
        const pending = ing && nameChanged(ing) && rowValid(ing) ? rowPayload(ing) : {};
        try {
            await axios.patch(
                `/api/admin/ingredients/${id}`,
                { ...pending, name_en: patch.en, name_vi: patch.vi },
                auth,
            );
            await fetchAll();
        } catch (/** @type {any} */ err) {
            console.error(err);
            notify(i18n.t('common:translations.saveFailed'), { icon: '⚠️' });
        }
    };

    /** @param {import('../../types').Ingredient} ing */
    const deleteIngredient = async (ing) => {
        const ok = await confirm(t('cost.ingDeleteConfirm', { name: ingredientName(ing) }), {
            title: t('cost.ingDeleteTitle'),
            confirmText: t('cost.delete'),
            danger: true,
        });
        if (!ok) return;
        try {
            await axios.delete(`/api/admin/ingredients/${ing.id}`, auth);
            notify(t('cost.deleted'), { icon: '🗑️' });
            await fetchAll();
        } catch (/** @type {any} */ err) {
            console.error(err);
            notify(t('cost.deleteFailed'), { icon: '⚠️' });
        }
    };

    // ---- 레시피 + 수동원가 저장 ----
    const saveRecipe = async () => {
        if (!selectedMenu) return;
        const items = ingredients
            .map((ing) => ({ ingredient_id: ing.id, amount: Number(draftAmounts[ing.id]) || 0 }))
            .filter((it) => it.amount > 0);
        try {
            await axios.put(`/api/admin/recipes/${selectedMenu.menu_id}`, { items }, auth);
            await axios.patch(
                `/api/admin/menu/${selectedMenu.menu_id}/cost-override`,
                {
                    cost_override: overrideOn ? Number(overrideValue) || 0 : null,
                },
                auth,
            );
            notify(t('cost.recipeSaved', { name: displayMenuName(selectedMenu.name) }), { icon: '✅' });
            await fetchAll();
        } catch (/** @type {any} */ err) {
            console.error(err);
            notify(t('cost.recipeSaveFailed'), { icon: '⚠️' });
        }
    };

    const styleTag = (
        <style>{`
                .cost-table-wrap { width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; }
                .cost-table { width: 100%; border-collapse: collapse; font-size: .92rem; }
                .cost-table th, .cost-table td { padding: 10px 8px; border-bottom: 1px solid var(--border-color, #eee); text-align: right; white-space: nowrap; }
                .cost-table th { color: var(--text-secondary, #888); font-weight: 700; font-size: .82rem; white-space: normal; vertical-align: bottom; }
                /* 언어에 따라 메뉴 이름·배지가 길어진다. 이름 칸은 줄바꿈해 숫자 열이 화면 밖으로 밀리지 않게 한다. */
                .cost-table td.l { white-space: normal; }
                .cost-table td.l .badge { white-space: normal; text-align: center; }
                .cost-table td.l, .cost-table th.l { text-align: left; }
                /* input과 select를 한 클래스로 묶어 쓰는데, 둘은 브라우저 기본 스타일(폰트·내부 여백)이
                   서로 달라 같은 padding을 줘도 높이가 어긋난다. Safari에서 특히 두드러진다.
                   그래서 세로 padding 대신 height로 높이를 고정한다 — WebKit은 select의 세로 padding을
                   일부 무시하므로 padding만으로는 맞출 수 없다.
                   폰트도 상속시킨다. 폼 요소는 기본적으로 페이지 폰트를 물려받지 않아 글자 크기까지 달라진다. */
                .cost-input { width: 92px; min-width: 0; height: 32px; padding: 0 8px; font-family: inherit; font-size: .92rem; line-height: normal; border: 1px solid var(--border-color, #ddd); border-radius: 8px; background: var(--bg-color, #fff); color: var(--text-primary, #222); text-align: right; vertical-align: middle; box-sizing: border-box; }
                .cost-input.name { width: 130px; text-align: left; }
                .cost-input.unit { width: 64px; text-align: center; }
                .cost-input.cat { width: auto; min-width: 86px; text-align: center; }
                /* 이름 칸 옆에 번역 버튼, 펼친 입력칸은 그 아래 두 줄(.ti-panel은 flex-basis 100%) */
                .ing-name { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; width: 260px; }
                .ing-name .cost-input.name { flex: 1; width: auto; }
                .ing-name .ti-toggle { height: 32px; }
                .ing-name .ti-panel { flex-wrap: nowrap; }
                .ing-name .ti-input { min-width: 0; }
                .cost-table tbody td { vertical-align: top; }
                .cost-table tbody td.cost-unitcost { line-height: 32px; }
                .cost-unitcost { color: var(--text-secondary, #777); font-weight: 700; }
                .cost-nav { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
                .menu-pills { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
                .menu-pill { padding: 8px 14px; border-radius: 999px; border: 1px solid var(--border-color, #ddd); background: var(--bg-color, #f7f7f7); color: var(--text-primary, #333); font-weight: 700; cursor: pointer; font-size: .9rem; transition: all .15s ease; }
                .menu-pill.active { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
                .recipe-group { margin-bottom: 18px; }
                .recipe-group-head { font-size: .9rem; font-weight: 800; color: var(--text-secondary, #777); margin: 0 0 10px; padding-bottom: 6px; border-bottom: 1px dashed var(--border-color, #e3e3e3); }
                /* 입력 칸을 고정 폭으로(=auto가 input 본질너비로 부풀어 이름 칸을 찌부시키는 문제 방지) */
                .recipe-grid { display: grid; grid-template-columns: minmax(0, 1fr) 132px; gap: 10px 14px; align-items: center; }
                .recipe-name { color: var(--text-primary, #333); font-weight: 600; word-break: keep-all; }
                .recipe-sub { color: var(--text-secondary, #999); font-weight: 600; font-size: .8rem; margin-left: 6px; }
                .cost-summary { display: flex; flex-wrap: wrap; gap: 22px; margin: 4px 0 20px; }
                .cost-summary .item { display: flex; flex-direction: column; gap: 3px; }
                .cost-summary .k { font-size: .82rem; color: var(--text-secondary, #888); font-weight: 600; }
                .cost-summary .v { font-size: 1.5rem; font-weight: 800; color: var(--text-primary, #222); }
                .badge { display: inline-block; font-size: .7rem; font-weight: 800; padding: 2px 7px; border-radius: 6px; margin-left: 6px; vertical-align: middle; }
                .badge.manual { background: #ede7f6; color: #6a1b9a; }
                .badge.norecipe { background: var(--warning-bg); color: var(--warning); }
                .pos { color: #2e7d32; font-weight: 800; }
                .neg { color: #c62828; font-weight: 800; }
                .editor-foot { display: flex; align-items: center; justify-content: space-between; gap: 14px; margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--border-color, #eee); flex-wrap: wrap; }
                .override-row { display: flex; align-items: center; gap: 8px; color: var(--text-secondary, #777); font-size: .88rem; }
                .hint { color: var(--text-secondary, #999); font-size: .85rem; line-height: 1.5; }
            `}</style>
    );

    // 분석 화면 우측 상단: 편집 탭으로 이동하는 버튼들
    // 테마 토글만 고정 바에, 화면 전환 버튼은 고정 바 아래 흐름에 둔다.
    const navActions = (
        <>
            <Button variant="secondary" icon="🧺" onClick={() => setView('ingredients')}>
                {t('cost.navIngredients')}
            </Button>
            <Button variant="secondary" icon="📝" onClick={() => setView('recipes')}>
                {t('cost.navRecipes')}
            </Button>
        </>
    );

    const ingredientsCard = (
        <StatCard
            title={t('cost.navIngredients')}
            icon="🧺"
            loading={loading}
            wide
            subtitle={ingredients.length > 0 ? t('cost.itemCount', { count: ingredients.length }) : null}
        >
            <div className="cost-table-wrap">
                <table className="cost-table">
                    <thead>
                        <tr>
                            <th className="l">{t('cost.colIngredient')}</th>
                            <th>{t('cost.colCategory')}</th>
                            <th>{t('cost.colPrice')}</th>
                            <th>{t('cost.colAmount')}</th>
                            <th>{t('cost.colUnit')}</th>
                            <th>{t('cost.colUnitCost')}</th>
                            <th></th>
                        </tr>
                    </thead>
                    <tbody>
                        {ingredients.map((ing) => (
                            <tr key={ing.id}>
                                <td className="l">
                                    <div className="ing-name">
                                        <input
                                            className="cost-input name"
                                            value={ing.name}
                                            onChange={(e) => editIngredientField(ing.id, 'name', e.target.value)}
                                            onBlur={() => saveIngredient(ing)}
                                        />
                                        <TranslationInputs
                                            name={ing.name}
                                            compact
                                            en={ing.name_en}
                                            vi={ing.name_vi}
                                            onSave={(patch) => void saveIngredientName(ing.id, patch)}
                                        />
                                    </div>
                                </td>
                                <td>
                                    <select
                                        className="cost-input cat"
                                        value={catOf(ing)}
                                        onChange={(e) => editIngredientField(ing.id, 'category', e.target.value)}
                                        onBlur={() => saveIngredient(ing)}
                                    >
                                        {CATEGORIES.map((c) => (
                                            <option key={c} value={c}>
                                                {catLabel(c)}
                                            </option>
                                        ))}
                                    </select>
                                </td>
                                <td>
                                    <input
                                        className="cost-input"
                                        type="number"
                                        value={ing.purchase_price}
                                        onChange={(e) => editIngredientField(ing.id, 'purchase_price', e.target.value)}
                                        onBlur={() => saveIngredient(ing)}
                                    />
                                </td>
                                <td>
                                    <input
                                        className="cost-input"
                                        type="number"
                                        value={ing.purchase_amount}
                                        onChange={(e) => editIngredientField(ing.id, 'purchase_amount', e.target.value)}
                                        onBlur={() => saveIngredient(ing)}
                                    />
                                </td>
                                <td>
                                    <select
                                        className="cost-input unit"
                                        value={UNITS.includes(ing.unit) ? ing.unit : '개'}
                                        onChange={(e) => {
                                            editIngredientField(ing.id, 'unit', e.target.value);
                                        }}
                                        onBlur={() => saveIngredient(ing)}
                                    >
                                        {UNITS.map((u) => (
                                            <option key={u} value={u}>
                                                {unitLabel(u)}
                                            </option>
                                        ))}
                                    </select>
                                </td>
                                <td className="cost-unitcost">
                                    {t('cost.perUnit', {
                                        cost: formatNumber(unitCostOf(ing), { maximumFractionDigits: 2 }),
                                        unit: unitLabel(ing.unit),
                                    })}
                                </td>
                                <td>
                                    <Button variant="danger" size="sm" onClick={() => deleteIngredient(ing)}>
                                        {t('cost.delete')}
                                    </Button>
                                </td>
                            </tr>
                        ))}
                        {/* 추가 행 */}
                        <tr>
                            <td className="l">
                                <div className="ing-name">
                                    <input
                                        className="cost-input name"
                                        placeholder={t('cost.namePlaceholder')}
                                        value={newIng.name}
                                        onChange={(e) => setNewIng({ ...newIng, name: e.target.value })}
                                    />
                                    {/* 추가 전이라 서버에 저장하지 않고 입력값만 들고 있는다 */}
                                    <TranslationInputs
                                        name={newIng.name}
                                        compact
                                        en={newIng.name_en}
                                        vi={newIng.name_vi}
                                        onSave={(patch) =>
                                            setNewIng((prev) => ({
                                                ...prev,
                                                name_en: patch.en ?? prev.name_en,
                                                name_vi: patch.vi ?? prev.name_vi,
                                            }))
                                        }
                                    />
                                </div>
                            </td>
                            <td>
                                <select
                                    className="cost-input cat"
                                    value={newIng.category}
                                    onChange={(e) => setNewIng({ ...newIng, category: e.target.value })}
                                >
                                    {CATEGORIES.map((c) => (
                                        <option key={c} value={c}>
                                            {catLabel(c)}
                                        </option>
                                    ))}
                                </select>
                            </td>
                            <td>
                                <input
                                    className="cost-input"
                                    type="number"
                                    placeholder="20000"
                                    value={newIng.purchase_price}
                                    onChange={(e) => setNewIng({ ...newIng, purchase_price: e.target.value })}
                                />
                            </td>
                            <td>
                                <input
                                    className="cost-input"
                                    type="number"
                                    placeholder="1000"
                                    value={newIng.purchase_amount}
                                    onChange={(e) => setNewIng({ ...newIng, purchase_amount: e.target.value })}
                                />
                            </td>
                            <td>
                                <select
                                    className="cost-input unit"
                                    value={newIng.unit}
                                    onChange={(e) => setNewIng({ ...newIng, unit: e.target.value })}
                                >
                                    {UNITS.map((u) => (
                                        <option key={u} value={u}>
                                            {unitLabel(u)}
                                        </option>
                                    ))}
                                </select>
                            </td>
                            <td className="cost-unitcost">—</td>
                            <td>
                                <Button size="sm" onClick={addIngredient}>
                                    {t('cost.add')}
                                </Button>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <p className="hint" style={{ marginTop: 12 }}>
                {t('cost.ingHint1')}
                <br />
                <Trans i18nKey="cost.ingHint2" ns="admin" components={{ b: <b /> }} />
            </p>
        </StatCard>
    );

    const recipeCard = (
        <StatCard title={t('cost.recipeTitle')} icon="📝" loading={loading} wide subtitle={t('cost.recipeSubtitle')}>
            {menus.length === 0 ? (
                <p className="hint">{t('cost.noMenus')}</p>
            ) : (
                <>
                    <div className="menu-pills">
                        {menus.map((m) => (
                            <button
                                key={m.menu_id}
                                className={`menu-pill ${selectedMenuId === m.menu_id ? 'active' : ''}`}
                                onClick={() => selectMenu(m)}
                            >
                                {displayMenuName(m.name)}
                            </button>
                        ))}
                    </div>

                    {!selectedMenu ? (
                        <p className="hint">{t('cost.pickMenu')}</p>
                    ) : ingredients.length === 0 ? (
                        <p className="hint">{t('cost.addIngFirst')}</p>
                    ) : (
                        <>
                            {ingredientsByCategory.map((group) => (
                                <div key={group.category} className="recipe-group">
                                    <div className="recipe-group-head">
                                        {group.category === '부자재' ? t('cost.groupSub') : t('cost.groupFood')}
                                    </div>
                                    <div className="recipe-grid">
                                        {group.items.map((ing) => (
                                            <div key={ing.id} style={{ display: 'contents' }}>
                                                <div className="recipe-name">
                                                    {ingredientName(ing)}
                                                    <span className="recipe-sub">
                                                        {t('cost.perUnit', {
                                                            cost: formatNumber(unitCostOf(ing), {
                                                                maximumFractionDigits: 2,
                                                            }),
                                                            unit: unitLabel(ing.unit),
                                                        })}
                                                    </span>
                                                </div>
                                                <div
                                                    style={{
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: 8,
                                                        justifyContent: 'flex-end',
                                                    }}
                                                >
                                                    <input
                                                        className="cost-input"
                                                        type="number"
                                                        min="0"
                                                        placeholder="0"
                                                        value={draftAmounts[ing.id] ?? ''}
                                                        onChange={(e) =>
                                                            setDraftAmounts({
                                                                ...draftAmounts,
                                                                [ing.id]: e.target.value,
                                                            })
                                                        }
                                                    />
                                                    <span
                                                        style={{
                                                            color: 'var(--text-secondary,#999)',
                                                            width: 24,
                                                        }}
                                                    >
                                                        {unitLabel(ing.unit)}
                                                    </span>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            ))}

                            <div className="editor-foot">
                                <div className="override-row">
                                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                                        <input
                                            type="checkbox"
                                            checked={overrideOn}
                                            onChange={(e) => setOverrideOn(e.target.checked)}
                                        />
                                        {t('cost.manualCost')}
                                    </label>
                                    {overrideOn && (
                                        <input
                                            className="cost-input"
                                            type="number"
                                            placeholder={t('cost.manualPlaceholder')}
                                            value={overrideValue}
                                            onChange={(e) => setOverrideValue(e.target.value)}
                                        />
                                    )}
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                                    <span className="hint">
                                        {t('cost.cupCost')}{' '}
                                        <b style={{ color: 'var(--text-primary,#222)', fontSize: '1.1rem' }}>
                                            {overrideOn ? wonText(overrideValue) : wonText(draftCost)}
                                        </b>{' '}
                                        <span className="recipe-sub">
                                            {t('cost.catBreakdown', {
                                                food: won(draftCostByCat['식재료']),
                                                sub: won(draftCostByCat['부자재']),
                                            })}
                                        </span>
                                        {overrideOn && (
                                            <span className="recipe-sub">
                                                {t('cost.manualNote', { cost: wonText(draftCost) })}
                                            </span>
                                        )}
                                        {' · '}
                                        {t('cost.profit')}{' '}
                                        <b
                                            className={
                                                selectedMenu.price -
                                                    (overrideOn ? Number(overrideValue) || 0 : draftCost) >=
                                                0
                                                    ? 'pos'
                                                    : 'neg'
                                            }
                                        >
                                            {wonText(
                                                selectedMenu.price -
                                                    (overrideOn ? Number(overrideValue) || 0 : draftCost),
                                            )}
                                        </b>
                                    </span>
                                    <Button onClick={saveRecipe}>{t('cost.save')}</Button>
                                </div>
                            </div>
                        </>
                    )}
                </>
            )}
        </StatCard>
    );

    const analysisCard = (
        <StatCard
            title={t('cost.marginTitle')}
            icon="📊"
            loading={loading}
            wide
            subtitle={
                analysis.length > 0 ? t('cost.avgMarginSubtitle', { percent: (avgMargin * 100).toFixed(0) }) : null
            }
        >
            <div className="cost-summary">
                <div className="item">
                    <span className="k">{t('cost.avgMargin')}</span>
                    <span className="v">{(avgMargin * 100).toFixed(0)}%</span>
                </div>
                {profitRanking[0] && (
                    <div className="item">
                        <span className="k">{t('cost.topProfit')}</span>
                        <span className="v">
                            {displayMenuName(profitRanking[0].name)} · {wonText(profitRanking[0].profit)}
                        </span>
                    </div>
                )}
            </div>

            <div className="cost-table-wrap" style={{ marginBottom: 24 }}>
                <table className="cost-table">
                    <thead>
                        <tr>
                            <th className="l">{t('cost.colMenu')}</th>
                            <th>{t('cost.colSell')}</th>
                            <th>{t('cost.colCost')}</th>
                            <th>{t('cost.colProfit')}</th>
                            <th>{t('cost.colMargin')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {analysis.map((r) => (
                            <tr key={r.menu_id}>
                                <td className="l">
                                    {displayMenuName(r.name)}
                                    {r.manual && <span className="badge manual">{t('cost.manualBadge')}</span>}
                                    {!r.manual && !r.hasRecipe && (
                                        <span className="badge norecipe">{t('cost.noRecipeBadge')}</span>
                                    )}
                                </td>
                                <td>{won(r.price)}</td>
                                <td>{won(r.cost)}</td>
                                <td className={r.profit >= 0 ? 'pos' : 'neg'}>{won(r.profit)}</td>
                                <td className={r.profit >= 0 ? 'pos' : 'neg'}>{(r.margin * 100).toFixed(0)}%</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            <BarList
                data={profitRanking}
                label={(r) => displayMenuName(r.name)}
                value={(r) => r.profit}
                sublabel={(r) =>
                    t('cost.profitMargin', { profit: wonText(r.profit), percent: (r.margin * 100).toFixed(0) })
                }
                highlightTop={3}
            />
        </StatCard>
    );

    // 원재료 관리 탭
    if (view === 'ingredients') {
        return (
            <StatsLayout
                title={t('cost.titleIngredients')}
                onBack={() => setView('analysis')}
                actions={<AdminUserMenu />}
            >
                {styleTag}
                {ingredientsCard}
            </StatsLayout>
        );
    }

    // 메뉴별 레시피 탭
    if (view === 'recipes') {
        return (
            <StatsLayout title={t('cost.titleRecipes')} onBack={() => setView('analysis')} actions={<AdminUserMenu />}>
                {styleTag}
                {recipeCard}
            </StatsLayout>
        );
    }

    // 기본: 원가·순익 분석(통계) — 우측 상단 버튼으로 편집 탭 이동
    return (
        <StatsLayout title={t('cost.titleMain')} onBack={onBack} actions={<AdminUserMenu />} pageActions={navActions}>
            {styleTag}
            {analysisCard}
        </StatsLayout>
    );
}

export default CostAnalysis;
