import { useState, useEffect, useCallback, useMemo } from 'react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n';
import { formatNumber } from '../../i18n/format';
import { apiErrorMessage } from '../../i18n/apiError';
import { useNotification } from '../../hooks/useNotification';
import { slotNames } from '../../utils/slotNames';
import { localizeSlotLabel } from '../../utils/slotLabel';
import { displayName } from '../../i18n/contentNames';

/**
 * 측정 방식별 묶음. 화면에서 이 순서대로 나온다.
 *
 * 품목 순서가 아니라 '어디서 어떻게 세는지'로 묶는 이유: 실제 동선이 그렇다.
 * 창고에서 봉지를 세고, 냉장고 앞에서 캔을 세고, 저울을 꺼내 통을 올린다.
 * 한 묶음을 끝내고 다음 자리로 옮기면 되니 오가는 일이 줄고, 빠뜨리기도 어렵다.
 */
// titleKey·hintKey는 inventory 네임스페이스의 번역 키다.
const GROUPS = [
    {
        mode: 'pack',
        titleKey: 'groups.pack.title',
        icon: '📦',
        // 예전 문구는 '뜯지 않은 것만'이었는데 실제로는 뜯은 것도 소수로 적고 계셨다.
        // 화면 설명과 하는 일이 다르면 사람마다 다르게 적는다.
        // '안 뜯은/뜯은'이 아니라 '다 찬/쓰던'으로 부른다. 박스를 먼저 다 뜯어 두는 매장(은혜관)은
        // 박스 안에 가득 찬 줄이 있어도 '안 뜯은 것'이라 부르기 애매해 헷갈렸다. 판단에 필요한 건
        // 포장 상태가 아니라 가득 찬 게 몇 개인지다. 과자처럼 낱개로 세는 품목도 이 묶음에 '개'로 들어온다.
        hintKey: 'groups.pack.hint',
    },
    { mode: 'each', titleKey: 'groups.each.title', icon: '🧊', hintKey: 'groups.each.hint' },
    {
        mode: 'weight',
        titleKey: 'groups.weight.title',
        icon: '⚖️',
        hintKey: 'groups.weight.hint',
    },
];

/** 숫자만 남긴다. 소수점 한 개까지 허용(0.5봉지처럼). 쉼표 소수(베트남어 '2,3')도 점으로 바꿔 받는다. */
const clean = (/** @type {string} */ v) => {
    const s = String(v)
        .replace(/,/g, '.')
        .replace(/[^0-9.]/g, '');
    const [head, ...rest] = s.split('.');
    return rest.length > 0 ? `${head}.${rest.join('').slice(0, 2)}` : head;
};

/**
 * 직원용 재고 조사 화면.
 *
 * 회차(매장마다 관리자가 정한 시각)는 서버가 자기 시계로 정한다. 직원이 고르게 하면 회차와 실제
 * 제출 시각이 어긋난 기록이 남는다(위생 점검에서 겪었다).
 *
 * @param {{onClose: () => void}} props
 */
function InventoryCount({ onClose }) {
    const { t } = useTranslation('inventory');
    const { t: tc } = useTranslation('common');
    const { notify, confirm } = useNotification();
    const [items, setItems] = useState(/** @type {any[]} */ ([]));
    const [slot, setSlot] = useState('');
    const [slots, setSlots] = useState(/** @type {Record<string, any>} */ ({}));
    // 회차는 매장이 정한다(관리자 화면). 개수도 시각도 매장마다 달라 서버가 준 목록을 그대로 쓴다.
    const [slotList, setSlotList] = useState(/** @type {any[]} */ ([]));
    // 오늘은 적용되는 회차가 없는 요일(미운영일). 막지는 않고 알린다 — 누가 나와 조사할 수도 있다.
    const [offDay, setOffDay] = useState(false);
    const [previous, setPrevious] = useState(/** @type {Record<string, any>} */ ({}));
    const [existing, setExisting] = useState(/** @type {any} */ (null));
    /**
     * 품목 id → {quantity, spare} 문자열. 입력 중에는 문자열로 두어야 '0.' 같은 중간 상태가 안 깨진다.
     * over는 저울 품목이 저울 최대 무게를 넘었다는 표시(거의 가득 찬 통). 그때는 무게를 적지 않는다.
     */
    const [values, setValues] = useState(
        /** @type {Record<string, {quantity: string, spare: string, over?: boolean}>} */ ({}),
    );
    // 매장 저울의 최대 무게(g). 이 이상은 잴 수 없어 '넘침'으로 받는다.
    const [scaleMax, setScaleMax] = useState(1000);
    const [memo, setMemo] = useState('');
    // 저장하지 않은 입력이 있는지. 그대로 닫으면 사라지므로 닫기 전에 묻는다.
    const [dirty, setDirty] = useState(false);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);

    const authCfg = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });

    const load = useCallback(async () => {
        try {
            const res = await axios.get('/api/inventory/today', authCfg());
            const { items: list, slots: bySlot, slot_list: available, current_slot: cur, previous: prev } = res.data;
            setItems(list);
            setSlots(bySlot);
            setSlotList(available ?? []);
            setOffDay(Boolean(res.data.off_day));
            setPrevious(prev ?? {});
            setScaleMax(Number(res.data.scale_max_g) || 1000);

            // 지금 회차에 기록이 없어도 오늘 임시 저장해 둔 조사가 있으면 그걸 이어서 연다.
            // 조사하다 자리를 비운 사이 회차 경계를 넘길 수 있다 — 그때 빈 화면이 뜨면 적어 둔 숫자를
            // 잃어버린 줄 안다. 이어서 제출하면 처음 저장한 회차로 기록된다(숫자를 센 때가 그 회차다).
            const draft = Object.values(bySlot ?? {})
                .filter((c) => c?.is_draft)
                .sort((a, b) => String(b.slot).localeCompare(String(a.slot)))[0];
            const mine = bySlot?.[cur] ?? draft ?? null;
            setSlot(mine?.slot ?? cur);
            setExisting(mine);
            if (mine) {
                // 이미 낸(또는 임시 저장한) 회차면 그때 적은 값으로 채운다. 임시 저장의 빈 칸은 null로 온다.
                /** @type {Record<string, {quantity: string, spare: string, over?: boolean}>} */
                const filled = {};
                for (const r of mine.items ?? []) {
                    if (r.item_id == null) continue;
                    const over = r.over_scale === 1;
                    filled[r.item_id] = {
                        quantity: over || r.quantity == null ? '' : String(Number(r.quantity)),
                        spare: r.spare_count == null ? '' : String(Number(r.spare_count)),
                        over,
                    };
                }
                setValues(filled);
                setMemo(mine.memo ?? '');
            } else {
                setValues({});
                setMemo('');
            }
            setDirty(false);
        } catch {
            notify(i18n.t('inventory:count.loadFailed'), { icon: '⚠️', dedupeKey: 'load-inventory' });
        } finally {
            setLoading(false);
        }
    }, [notify]);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void load();
    }, [load]);

    /** @param {number} id @param {'quantity'|'spare'} field @param {string} v */
    const setValue = (id, field, v) => {
        setDirty(true);
        setValues((prev) => {
            const cur = prev[id] ?? { quantity: '', spare: '' };
            return { ...prev, [id]: { ...cur, [field]: clean(v) } };
        });
    };

    /**
     * 저울 품목의 무게. 저울 최대 무게 이상을 적으면 '넘침'으로 바꾼다 — 저울이 넘치면
     * 화면에 뜬 숫자 자체를 믿을 수 없어서, 적은 숫자를 그대로 두지 않는다.
     * @param {number} id @param {string} v
     */
    const setWeight = (id, v) => {
        const cleaned = clean(v);
        const over = cleaned !== '' && Number(cleaned) >= scaleMax;
        setDirty(true);
        setValues((prev) => {
            const cur = prev[id] ?? { quantity: '', spare: '' };
            return { ...prev, [id]: { ...cur, quantity: over ? '' : cleaned, over: over || cur.over } };
        });
    };

    /** '넘침'을 켜고 끈다. 켜면 적어 둔 무게는 지운다. @param {number} id */
    const toggleOver = (id) => {
        setDirty(true);
        setValues((prev) => {
            const cur = prev[id] ?? { quantity: '', spare: '' };
            return { ...prev, [id]: { ...cur, quantity: '', over: !cur.over } };
        });
    };

    /** 입력을 마쳤는지. 저울이 넘친 품목은 무게 없이도 마친 것이다. @param {any} i */
    const isFilled = (i) => Boolean(values[i.id]?.over) || String(values[i.id]?.quantity ?? '').trim() !== '';

    const grouped = useMemo(
        () =>
            GROUPS.map((g) => ({ ...g, list: items.filter((i) => i.measure_mode === g.mode) })).filter(
                (g) => g.list.length > 0,
            ),
        [items],
    );

    const filledCount = items.filter(isFilled).length;
    const complete = items.length > 0 && filledCount === items.length;
    const isDraft = Boolean(existing?.is_draft);
    // 이미 제출한 기록. 임시 저장으로 되돌릴 수 없으니(현재 재고·알림에 이미 쓰였다) 빈 칸이 있으면 막는다.
    const isFinal = Boolean(existing) && !isDraft;

    /**
     * 저장. 모든 칸이 차 있으면 제출(기록이 된다), 비어 있는 칸이 있으면 임시 저장이다.
     * 임시 저장은 기록이 아니다 — 현재 재고·주문 필요 알림에 잡히지 않고, 나중에 이어서 채워 제출해야 한다.
     */
    const submit = async () => {
        const missing = items.find((i) => !isFilled(i));
        const draft = Boolean(missing);
        if (missing && isFinal) {
            notify(t('count.quantityMissing', { name: displayName('inventoryItem', missing.name) }), { icon: '⚠️' });
            return;
        }
        if (draft && !dirty && isDraft) {
            // 바뀐 게 없으면 다시 저장할 필요가 없다. 자리를 비우려던 것이니 그냥 닫는다.
            onClose();
            return;
        }
        const question = draft
            ? t('count.draftQuestion', { count: items.length - filledCount })
            : isFinal
              ? t('count.editQuestion')
              : t('count.submitQuestion');
        if (
            !(await confirm(question, {
                confirmText: draft ? t('count.draftSave') : isFinal ? t('count.edit') : t('count.submit'),
            }))
        ) {
            return;
        }

        setSaving(true);
        const body = {
            draft,
            items: items.map((i) => {
                const v = values[i.id];
                const over = i.measure_mode === 'weight' && Boolean(v?.over);
                const quantity = String(v?.quantity ?? '');
                const spare = String(v?.spare ?? '');
                return {
                    item_id: i.id,
                    // 넘친 통은 서버가 저울 최대 무게로 기록한다('이 이상').
                    // 빈 칸은 null로 보낸다. 0은 '다 떨어졌다'는 뜻이라 구별해야 한다.
                    quantity: over ? scaleMax : quantity === '' ? null : Number(quantity),
                    over_scale: over,
                    spare_count: i.measure_mode === 'weight' && spare !== '' ? Number(spare) : null,
                };
            }),
            memo,
        };
        try {
            if (existing) {
                await axios.put(`/api/inventory/counts/${existing.id}`, body, authCfg());
                notify(
                    draft
                        ? t('count.draftSaved')
                        : isDraft
                          ? t('count.slotSubmitted', {
                                slot: localizeSlotLabel(existing.slot_label, slot) || t('count.defaultSlot'),
                            })
                          : t('count.edited'),
                    { icon: draft ? '📝' : '✅' },
                );
            } else {
                const res = await axios.post('/api/inventory/counts', body, authCfg());
                // 어느 회차로 기록됐는지는 서버가 알려준다. 경계 시각을 넘겨 제출하면 화면이
                // 들고 있던 회차와 실제로 저장된 회차가 다를 수 있다.
                notify(
                    draft
                        ? t('count.slotDraftSaved', {
                              slot: localizeSlotLabel(res.data?.slot_label, slot) || t('count.defaultSlot'),
                          })
                        : t('count.slotSubmitted', {
                              slot: localizeSlotLabel(res.data?.slot_label, slot) || t('count.defaultSlot'),
                          }),
                    { icon: draft ? '📝' : '✅' },
                );
            }
            onClose();
        } catch (/** @type {any} */ err) {
            const status = err?.response?.status;
            if (status === 409 || status === 404) {
                // 다른 기기에서 먼저 저장했거나, 이어서 하던 임시 저장이 그사이 제출·삭제됐다.
                notify(t('count.reloading', { message: apiErrorMessage(err, t('count.changed')) }), {
                    icon: '⚠️',
                });
                setLoading(true);
                await load();
            } else {
                notify(apiErrorMessage(err, t('count.saveFailed')), { icon: '⚠️' });
            }
        } finally {
            setSaving(false);
        }
    };

    /** 저장하지 않은 입력이 있으면 닫기 전에 묻는다. 모르고 닫으면 적은 숫자가 모두 사라진다. */
    const close = async () => {
        if (
            dirty &&
            !(await confirm(isFinal ? t('count.discardEdits') : t('count.discardInput'), {
                title: t('count.closeTitle'),
                confirmText: t('count.closeConfirm'),
                cancelText: t('count.keepInputting'),
                danger: true,
            }))
        ) {
            return;
        }
        onClose();
    };

    /** 임시 저장을 버리고 지금 회차로 새로 시작한다. 예전 회차에 하다 만 조사가 남아 있을 때 쓴다. */
    const discardDraft = async () => {
        if (!existing?.is_draft) return;
        if (
            !(await confirm(t('count.discardDraftConfirm'), {
                confirmText: t('count.discardDraftButton'),
                danger: true,
            }))
        ) {
            return;
        }
        try {
            await axios.delete(`/api/inventory/counts/${existing.id}`, authCfg());
            notify(t('count.draftDiscarded'), { icon: '🗑️' });
        } catch (/** @type {any} */ err) {
            notify(apiErrorMessage(err, t('count.draftDiscardFailed')), { icon: '⚠️' });
        }
        setLoading(true);
        await load();
    };

    return (
        <div className="ic-overlay">
            <style>{`
                .ic-overlay { position: fixed; inset: 0; background: rgba(0,0,0,.6); backdrop-filter: blur(3px); z-index: 10000; display: flex; align-items: center; justify-content: center; padding: 20px; box-sizing: border-box; }
                .ic-modal { display: flex; flex-direction: column; width: 100%; max-width: 620px; max-height: 100%; background: var(--card-bg, #fff); border-radius: var(--radius-lg); box-shadow: var(--shadow-md); overflow: hidden; }
                .ic-head { padding: 18px 20px 12px; border-bottom: 1px solid var(--border-color, #eee); }
                .ic-title { margin: 0 0 8px; font-size: 1.25rem; font-weight: 800; color: var(--text-primary, #222); }
                .ic-slots { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
                .ic-slot { font-size: .78rem; font-weight: 700; padding: 4px 10px; border-radius: 999px; background: var(--bg-color, #f2f2f2); color: var(--text-secondary, #888); }
                .ic-slot.now { background: var(--accent-bg, #e8f0fe); color: var(--accent, #1a73e8); }
                .ic-slot.done { background: var(--success-bg); color: var(--success); }
                .ic-slot.draft { background: var(--warning-bg, #fff3e0); color: var(--warning, #ef6c00); }
                .ic-note { margin: 8px 0 0; font-size: .82rem; color: var(--text-secondary, #888); }
                .ic-note.draft { color: var(--warning, #ef6c00); word-break: keep-all; }
                .ic-link { padding: 0; margin-left: 4px; border: none; background: none; color: inherit; font: inherit; font-weight: 700; text-decoration: underline; cursor: pointer; }
                .ic-body { flex: 1; overflow-y: auto; padding: 8px 20px 16px; }

                .ic-group { margin-top: 16px; }
                .ic-group-head { display: flex; align-items: baseline; gap: 8px; margin-bottom: 4px; }
                .ic-group-name { flex-shrink: 0; white-space: nowrap; font-size: .95rem; font-weight: 800; color: var(--text-primary, #333); }
                .ic-group-hint { font-size: .74rem; color: var(--text-secondary, #999); word-break: keep-all; }

                .ic-row { display: flex; align-items: center; gap: 10px; padding: 9px 0; border-bottom: 1px solid var(--border-color, #f1f1f1); }
                .ic-name { flex: 1; min-width: 0; font-size: .95rem; color: var(--text-primary, #333); }
                .ic-prev { display: block; font-size: .72rem; color: var(--text-secondary, #aaa); margin-top: 2px; }
                .ic-field { display: flex; align-items: center; gap: 4px; }
                .ic-field input { width: 74px; padding: 9px 8px; font-size: 1rem; text-align: right; border: 1px solid var(--border-color, #ccc); border-radius: 8px; background: var(--bg-color, #fff); color: var(--text-primary, #222); font-family: inherit; box-sizing: border-box; }
                .ic-field input:focus { outline: 2px solid var(--accent, #1a73e8); outline-offset: -1px; }
                .ic-unit { font-size: .8rem; color: var(--text-secondary, #888); min-width: 26px; }
                .ic-field input:disabled { background: var(--border-color, #f0f0f0); color: var(--text-secondary, #888); }
                /* 저울이 넘친 통. 손가락으로 누르는 버튼이라 높이를 입력칸과 맞춘다. */
                .ic-over { box-sizing: border-box; height: 38px; padding: 0 10px; border: 1px solid var(--border-color, #ccc); border-radius: 8px; background: none; color: var(--text-secondary, #888); font-family: inherit; font-size: .82rem; font-weight: 700; cursor: pointer; white-space: nowrap; }
                .ic-over.on { background: var(--warning-bg, #fff3e0); border-color: var(--warning, #ef6c00); color: var(--warning, #ef6c00); }
                .ic-sub { font-size: .7rem; color: var(--text-secondary, #aaa); text-align: center; margin-bottom: 2px; }
                .ic-conv { font-size: .72rem; color: var(--text-secondary, #aaa); white-space: nowrap; min-width: 62px; text-align: right; }

                .ic-memo { width: 100%; margin-top: 18px; min-height: 60px; padding: 10px; border: 1px solid var(--border-color, #ccc); border-radius: 10px; background: var(--bg-color, #fff); color: var(--text-primary, #222); font-family: inherit; font-size: .9rem; box-sizing: border-box; resize: vertical; }

                .ic-foot { display: flex; align-items: center; gap: 10px; padding: 12px 20px; border-top: 1px solid var(--border-color, #eee); }
                .ic-count { flex: 1; font-size: .85rem; color: var(--text-secondary, #888); }
                .ic-btn { padding: 11px 18px; font-size: .95rem; font-weight: 700; border: none; border-radius: 10px; cursor: pointer; font-family: inherit; }
                .ic-btn.ghost { background: none; color: var(--text-secondary, #888); }
                .ic-btn.primary { background: var(--accent, #1a73e8); color: #fff; }
                .ic-btn:disabled { opacity: .5; cursor: default; }
                .ic-loading { padding: 40px 0; text-align: center; color: var(--text-secondary, #999); }

                @media (max-width: 620px) {
                    .ic-overlay { padding: 0; }
                    .ic-modal { max-width: none; height: 100%; border-radius: 0; }
                    .ic-conv { display: none; }
                }
            `}</style>

            <div className="ic-modal">
                <div className="ic-head">
                    <h2 className="ic-title">{t('count.title')}</h2>
                    <div className="ic-slots">
                        {/* 이름이 겹치면(미운영일에 '마감'이 둘 등) 시각을 붙여 구분한다. */}
                        {slotList.map((s, _i, all) => (
                            <span
                                key={s.slot_key}
                                className={`ic-slot ${s.slot_key === slot ? 'now' : ''} ${
                                    slots[s.slot_key] ? (slots[s.slot_key].is_draft ? 'draft' : 'done') : ''
                                }`}
                            >
                                {slotNames(all)(s.slot_key)}
                                {slots[s.slot_key]
                                    ? slots[s.slot_key].is_draft
                                        ? t('count.slotDraft')
                                        : t('count.slotDone')
                                    : ''}
                            </span>
                        ))}
                    </div>
                    {offDay && !loading && <p className="ic-note">{t('count.offDay')}</p>}
                    {isFinal && <p className="ic-note">{t('count.submittedBy', { name: existing.counted_by_name })}</p>}
                    {isDraft && (
                        <p className="ic-note draft">
                            {t('count.draftBy', {
                                name: existing.counted_by_name,
                                slot: localizeSlotLabel(existing.slot_label, slot),
                            })}
                            <button type="button" className="ic-link" onClick={discardDraft}>
                                {t('count.startOver')}
                            </button>
                        </p>
                    )}
                </div>

                <div className="ic-body">
                    {loading ? (
                        <p className="ic-loading">{t('count.loading')}</p>
                    ) : items.length === 0 ? (
                        <p className="ic-loading">{t('count.noItems')}</p>
                    ) : (
                        grouped.map((g) => (
                            <div className="ic-group" key={g.mode}>
                                <div className="ic-group-head">
                                    <span className="ic-group-name">
                                        {g.icon} {t(g.titleKey)}
                                    </span>
                                    <span className="ic-group-hint">{t(g.hintKey)}</span>
                                </div>
                                {g.list.map((item) => {
                                    const v = values[item.id] ?? { quantity: '', spare: '' };
                                    const prev = previous[item.id];
                                    const qty = Number(v.quantity);
                                    // 비어 있을 수 있다(봉당 개수가 들쭉날쭉한 품목). 그러면 환산을 안 보여준다.
                                    const per = item.count_per_pack == null ? null : Number(item.count_per_pack);
                                    return (
                                        <div className="ic-row" key={item.id}>
                                            <span className="ic-name">
                                                {displayName('inventoryItem', item.name)}
                                                {prev && (
                                                    <span className="ic-prev">
                                                        {prev.over_scale
                                                            ? t('count.prevOver', {
                                                                  qty: Number(prev.quantity),
                                                                  unit: displayName('unit', item.count_unit),
                                                              })
                                                            : t('count.prev', {
                                                                  qty: Number(prev.quantity),
                                                                  unit: displayName('unit', item.count_unit),
                                                              })}
                                                        {item.measure_mode === 'weight' && prev.spare_count > 0
                                                            ? t('count.prevSpare', {
                                                                  qty: Number(prev.spare_count),
                                                                  unit: displayName(
                                                                      'unit',
                                                                      item.container_unit ?? t('unit.container'),
                                                                  ),
                                                              })
                                                            : ''}
                                                    </span>
                                                )}
                                            </span>

                                            {item.measure_mode === 'weight' && (
                                                <div>
                                                    <div className="ic-sub">{t('count.sealed')}</div>
                                                    <div className="ic-field">
                                                        <input
                                                            inputMode="decimal"
                                                            value={v.spare}
                                                            placeholder="0"
                                                            onChange={(e) => setValue(item.id, 'spare', e.target.value)}
                                                            aria-label={t('count.sealedAria', {
                                                                name: displayName('inventoryItem', item.name),
                                                            })}
                                                        />
                                                        <span className="ic-unit">
                                                            {displayName(
                                                                'unit',
                                                                item.container_unit ?? t('unit.container'),
                                                            )}
                                                        </span>
                                                    </div>
                                                </div>
                                            )}

                                            <div>
                                                {item.measure_mode === 'weight' && (
                                                    <div className="ic-sub">{t('count.scale')}</div>
                                                )}
                                                <div className="ic-field">
                                                    <input
                                                        inputMode="decimal"
                                                        value={v.quantity}
                                                        disabled={Boolean(v.over)}
                                                        placeholder={
                                                            v.over ? t('count.overPlaceholder', { max: scaleMax }) : ''
                                                        }
                                                        onChange={(e) =>
                                                            item.measure_mode === 'weight'
                                                                ? setWeight(item.id, e.target.value)
                                                                : setValue(item.id, 'quantity', e.target.value)
                                                        }
                                                        aria-label={t('count.qtyAria', {
                                                            name: displayName('inventoryItem', item.name),
                                                        })}
                                                    />
                                                    <span className="ic-unit">
                                                        {displayName('unit', item.count_unit)}
                                                    </span>
                                                    {/* 저울 최대 무게를 넘는 통(거의 가득 찬 통)은 잴 수 없다. */}
                                                    {item.measure_mode === 'weight' && (
                                                        <button
                                                            type="button"
                                                            className={`ic-over ${v.over ? 'on' : ''}`}
                                                            aria-pressed={Boolean(v.over)}
                                                            onClick={() => toggleOver(item.id)}
                                                        >
                                                            {t('count.over')}
                                                        </button>
                                                    )}
                                                </div>
                                            </div>

                                            {/* 입력한 숫자가 실제로 얼마인지 옆에 보여준다. 자리를 잘못 눌렀을 때 알아차리기 쉽다. */}
                                            <span className="ic-conv">
                                                {v.quantity !== '' &&
                                                Number.isFinite(qty) &&
                                                item.measure_mode === 'pack' &&
                                                per &&
                                                per !== 1
                                                    ? `≈ ${formatNumber(Math.round(qty * per))}${displayName('unit', item.base_unit)}`
                                                    : ''}
                                                {item.measure_mode === 'weight' && v.over
                                                    ? item.tare_g != null
                                                        ? t('count.netAtLeast', {
                                                              n: formatNumber(
                                                                  Math.max(
                                                                      0,
                                                                      Math.round(scaleMax - Number(item.tare_g)),
                                                                  ),
                                                              ),
                                                          })
                                                        : t('count.atLeast', { n: formatNumber(scaleMax) })
                                                    : ''}
                                                {item.measure_mode === 'weight' &&
                                                !v.over &&
                                                item.tare_g != null &&
                                                v.quantity !== ''
                                                    ? t('count.net', {
                                                          n: formatNumber(
                                                              Math.max(0, Math.round(qty - Number(item.tare_g))),
                                                          ),
                                                      })
                                                    : ''}
                                            </span>
                                        </div>
                                    );
                                })}
                            </div>
                        ))
                    )}

                    {!loading && items.length > 0 && (
                        <textarea
                            className="ic-memo"
                            placeholder={t('count.memoPlaceholder')}
                            value={memo}
                            onChange={(e) => {
                                setDirty(true);
                                setMemo(e.target.value);
                            }}
                        />
                    )}
                </div>

                <div className="ic-foot">
                    <span className="ic-count">{items.length > 0 && `${filledCount} / ${items.length}`}</span>
                    <button className="ic-btn ghost" onClick={close}>
                        {tc('actions.close')}
                    </button>
                    {/* 빈 칸이 있으면 임시 저장, 다 채우면 제출. 누르기 전에 어느 쪽인지 버튼에서 보인다. */}
                    <button
                        className="ic-btn primary"
                        onClick={submit}
                        disabled={saving || loading || items.length === 0}
                    >
                        {saving
                            ? t('count.saving')
                            : isFinal
                              ? t('count.saveEdit')
                              : complete
                                ? t('count.submit')
                                : t('count.draftSave')}
                    </button>
                </div>
            </div>
        </div>
    );
}

export default InventoryCount;
