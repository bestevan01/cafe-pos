import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n';
import { localizeSlotLabel } from '../../utils/slotLabel';
import { formatNumber } from '../../i18n/format';
import StatsLayout from '../../components/stats/StatsLayout';
import StatCard from '../../components/stats/StatCard';
import AdminUserMenu from '../../components/AdminUserMenu';
import { socket, onResync } from '../../utils/socket';
import { useNotification } from '../../hooks/useNotification';
import { useAdminView } from '../../hooks/useAdminView';
import InventoryItems from './InventoryItems';
import { displayName } from '../../i18n/contentNames';

/** 서버가 'YYYY-MM-DD' 문자열로 준다. new Date(문자열)은 UTC로 해석돼 하루 밀리므로 직접 쪼갠다. */
const weekdayOf = (/** @type {string} */ ds) => {
    const [y, m, d] = ds.split('-').map(Number);
    const dow = new Date(y, m - 1, d).getDay(); // 0=일
    return i18n.t(`common:weekdays.${dow === 0 ? 7 : dow}`);
};

const hhmm = (/** @type {string} */ v) => {
    const d = new Date(v);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** 소수점 끝의 0을 지운다. 2.00 → 2, 0.50 → 0.5 */
const num = (/** @type {number} */ n) => formatNumber(n, { maximumFractionDigits: 2 });

/**
 * 한 품목의 남은 양을 사람이 읽는 말로.
 *
 * 봉 단위 품목은 '0.8봉'처럼 한 덩어리로 보여주면 위험이 묻힌다. 0.8봉은 여분이 하나도 없이
 * 쓰던 것만 남았다는 뜻이고, 1.2봉은 한 봉이 통째로 남아 있다는 뜻인데 숫자만 보면 비슷해 보인다.
 * 그래서 다 찬 개수와 쓰던 것의 남은 비율을 갈라 적는다. 여분이 없을 때만 '여분 없음'을 붙인다.
 *
 * '미개봉/뜯은 것'이라 부르지 않는다. 박스를 먼저 다 뜯어 두는 매장에서는 가득 찬 줄도 뜯은 박스 안에
 * 있어 '미개봉 10줄'이 사실과 달라 보였다. 판단에 필요한 건 포장 상태가 아니라 가득 찬 게 몇 개인지다.
 *
 * 저울 품목은 무게보다 통 단위가 와닿는다 — 눈대중으로 '0.5통'이라 부르던 감각이라서다.
 * @param {any} r
 */
function remainText(r) {
    if (r.measure_mode === 'weight') {
        // 저울이 넘친 통은 '이 이상'이다(저울 최대 무게를 넘어 잴 수 없었다).
        const more = r.at_least ? i18n.t('inventory:dash.atLeastSuffix') : '';
        const unit = displayName('unit', r.container_unit ?? i18n.t('inventory:unit.container'));
        if (r.tare_missing) {
            return i18n.t('inventory:remain.tareMissing', { qty: num(r.quantity), more, unit });
        }
        const spare =
            Number(r.spare_count) > 0 ? i18n.t('inventory:remain.spare', { qty: num(r.spare_count), unit }) : '';
        return `${num(r.net)}g${more}${spare}`;
    }
    if (r.measure_mode === 'each') return `${num(r.quantity)}${displayName('unit', r.count_unit)}`;

    // 창고 품목. 정수부가 다 찬 개수, 소수부가 쓰던 것의 남은 비율이다(서버 필드명은 unopened·opened_ratio).
    const full = Number(r.unopened ?? 0);
    const ratio = Number(r.opened_ratio ?? 0);
    const using = ratio > 0 ? i18n.t('inventory:remain.using', { percent: Math.round(ratio * 100) }) : '';
    if (full > 0)
        return using
            ? `${num(full)}${displayName('unit', r.count_unit)} + ${using}`
            : `${num(full)}${displayName('unit', r.count_unit)}`;
    return using ? i18n.t('inventory:remain.noSpareUsing', { using }) : i18n.t('inventory:remain.none');
}

/**
 * 관리자용 재고 현황.
 *
 * '주문 필요' 판단은 서버가 한다. 화면마다 따로 계산하면 기준이 갈라진다.
 * @param {{onBack: () => void}} props
 */
function InventoryDashboard({ onBack }) {
    const { t } = useTranslation('inventory');
    const { notify } = useNotification();
    const [view, setView] = useAdminView('inventory', /** @type {'home'|'items'} */ ('home'));
    const [latest, setLatest] = useState(/** @type {any} */ (null));
    const [history, setHistory] = useState(/** @type {any[]} */ ([]));
    const [openId, setOpenId] = useState(/** @type {number|null} */ (null));
    const [loading, setLoading] = useState(true);

    const authCfg = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });

    const load = useCallback(async () => {
        try {
            const [cur, list] = await Promise.all([
                axios.get('/api/admin/inventory/latest', authCfg()),
                axios.get('/api/admin/inventory/counts', authCfg()),
            ]);
            setLatest(cur.data);
            setHistory(list.data.counts ?? []);
        } catch {
            notify(i18n.t('inventory:dash.loadFailed'), { icon: '⚠️', dedupeKey: 'load-inventory-admin' });
        } finally {
            setLoading(false);
        }
    }, [notify]);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void load();
        // 직원이 제출하면 새로고침 없이 반영된다. 관리자는 이 화면을 띄워두고 보는 일이 많다.
        const refresh = () => void load();
        socket.on('inventory_updated', refresh);
        // 연결이 끊긴 동안 온 신호는 다시 오지 않는다. 돌아오면 다시 받는다(utils/socket.js).
        const offResync = onResync(refresh);
        return () => {
            offResync();
            socket.off('inventory_updated', refresh);
        };
    }, [load]);

    if (view === 'items')
        return (
            <InventoryItems
                onBack={() => {
                    setView('home');
                    void load();
                }}
            />
        );

    const rows = latest?.rows ?? [];
    const low = rows.filter((/** @type {any} */ r) => r.is_low);

    const navActions = (
        <button className="inv-nav" onClick={() => setView('items')}>
            {t('dash.items')}
        </button>
    );

    return (
        <StatsLayout title={t('dash.title')} onBack={onBack} actions={<AdminUserMenu />} pageActions={navActions}>
            <style>{`
                .inv-nav { padding: 8px 14px; font-size: .9rem; font-weight: 700; border: 1px solid var(--border-color, #ddd); border-radius: 10px; background: var(--card-bg, #fff); color: var(--text-primary, #333); cursor: pointer; font-family: inherit; }
                .inv-when { font-size: .85rem; color: var(--text-secondary, #888); margin: 0 0 12px; }

                .inv-low { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 4px; }
                .inv-low-chip { font-size: .88rem; font-weight: 700; padding: 6px 12px; border-radius: 999px; background: var(--danger-bg); color: var(--danger); }
                .inv-ok { color: var(--text-secondary, #999); font-size: .9rem; }

                .inv-group { margin-top: 14px; }
                .inv-group-name { font-size: .82rem; font-weight: 800; color: var(--text-secondary, #888); margin: 0 0 6px; }
                .inv-row { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--border-color, #f1f1f1); font-size: .93rem; }
                .inv-row.low { color: var(--danger); font-weight: 700; }
                .inv-label { flex: 1; min-width: 0; }
                .inv-amount { white-space: nowrap; }
                .inv-ratio { font-size: .76rem; color: var(--text-secondary, #aaa); margin-left: 6px; }
                .inv-row.low .inv-ratio { color: var(--danger); }
                .inv-delta { min-width: 58px; text-align: right; font-size: .8rem; color: var(--text-secondary, #aaa); white-space: nowrap; }
                .inv-delta.down { color: var(--danger); }
                .inv-tag { font-size: .72rem; font-weight: 700; padding: 2px 7px; border-radius: 999px; background: var(--danger-bg); color: var(--danger); white-space: nowrap; }
                .inv-tag.unknown { background: var(--warning-bg, #fff3e0); color: var(--warning, #ef6c00); }

                .inv-hist { border-bottom: 1px solid var(--border-color, #eee); }
                .inv-hist-head { display: flex; align-items: center; gap: 10px; width: 100%; padding: 11px 4px; background: none; border: none; font-family: inherit; font-size: .92rem; color: var(--text-primary, #333); cursor: pointer; text-align: left; }
                .inv-hist-date { font-weight: 700; }
                .inv-hist-slot { font-size: .76rem; font-weight: 700; padding: 2px 8px; border-radius: 999px; background: var(--accent-bg, #e8f0fe); color: var(--accent, #1a73e8); }
                .inv-hist-who { flex: 1; color: var(--text-secondary, #888); font-size: .85rem; }
                .inv-hist-body { padding: 2px 4px 14px; }
                .inv-memo { margin-top: 10px; padding: 9px 11px; border-radius: 8px; background: var(--bg-color, #f7f7f7); color: var(--text-secondary, #777); font-size: .85rem; }
                .inv-empty { color: var(--text-secondary, #999); font-size: .9rem; padding: 8px 4px; }
            `}</style>

            <StatCard
                title={t('dash.needOrder')}
                icon="🛒"
                wide
                loading={loading}
                subtitle={
                    latest?.count
                        ? t('dash.basis', {
                              date: latest.count.count_date,
                              slot: localizeSlotLabel(latest.count.slot_label, latest.count.slot) || latest.count.slot,
                          })
                        : null
                }
            >
                {!latest?.count ? (
                    <p className="inv-empty">{t('dash.noCounts')}</p>
                ) : low.length === 0 ? (
                    <p className="inv-ok">{t('dash.noneNeeded')}</p>
                ) : (
                    <div className="inv-low">
                        {low.map((/** @type {any} */ r) => (
                            <span className="inv-low-chip" key={r.item_id ?? r.item_label}>
                                {displayName('inventoryItem', r.item_label)} {remainText(r)}
                            </span>
                        ))}
                    </div>
                )}
            </StatCard>

            <StatCard
                title={t('dash.current')}
                icon="📦"
                wide
                loading={loading}
                empty={!latest?.count}
                subtitle={latest?.count ? `${latest.count.counted_by_name} · ${hhmm(latest.count.counted_at)}` : null}
            >
                {['pack', 'each', 'weight'].map((mode) => {
                    const list = rows.filter((/** @type {any} */ r) => r.measure_mode === mode);
                    if (list.length === 0) return null;
                    const name = t(`groups.${mode}.title`);
                    return (
                        <div className="inv-group" key={mode}>
                            <p className="inv-group-name">{name}</p>
                            {list.map((/** @type {any} */ r) => (
                                <div className={`inv-row ${r.is_low ? 'low' : ''}`} key={r.item_id ?? r.item_label}>
                                    <span className="inv-label">{displayName('inventoryItem', r.item_label)}</span>
                                    <span className="inv-amount">
                                        {remainText(r)}
                                        {r.measure_mode === 'weight' && r.total_ratio != null && (
                                            <span className="inv-ratio">
                                                ({num(r.total_ratio)}
                                                {displayName('unit', r.container_unit ?? t('unit.container'))}
                                                {r.at_least ? t('dash.atLeastSuffix') : ''})
                                            </span>
                                        )}
                                        {r.measure_mode === 'pack' && r.amount != null && (
                                            <span className="inv-ratio">
                                                ({num(r.amount)}
                                                {displayName('unit', r.base_unit)})
                                            </span>
                                        )}
                                    </span>
                                    {/* 직전 회차 대비 증감. 얼마나 빨리 줄고 있는지가 주문 시점을 정한다. */}
                                    <span className={`inv-delta ${r.delta < 0 ? 'down' : ''}`}>
                                        {r.delta === null || r.delta === 0
                                            ? ''
                                            : `${r.delta > 0 ? '+' : ''}${num(r.delta)}`}
                                    </span>
                                    {r.is_low && <span className="inv-tag">{t('dash.orderTag')}</span>}
                                    {/* 저울이 넘쳐 최솟값만 아는데, 주문 기준이 그보다 높아 판단할 수 없다. */}
                                    {r.low_unknown && (
                                        <span className="inv-tag unknown" title={t('dash.unknownTitle')}>
                                            {t('dash.unknown')}
                                        </span>
                                    )}
                                </div>
                            ))}
                        </div>
                    );
                })}
                {latest?.count?.memo && <div className="inv-memo">{t('dash.memo', { memo: latest.count.memo })}</div>}
            </StatCard>

            <StatCard
                title={t('dash.history')}
                icon="🗒️"
                wide
                loading={loading}
                empty={history.length === 0}
                subtitle={history.length > 0 ? t('dash.recent', { count: history.length }) : null}
            >
                {history.map((c) => (
                    <div className="inv-hist" key={c.id}>
                        <button className="inv-hist-head" onClick={() => setOpenId(openId === c.id ? null : c.id)}>
                            <span className="inv-hist-date">
                                {c.count_date} ({weekdayOf(c.count_date)})
                            </span>
                            <span className="inv-hist-slot">{localizeSlotLabel(c.slot_label, c.slot) || c.slot}</span>
                            <span className="inv-hist-who">
                                {c.counted_by_name} · {hhmm(c.counted_at)}
                            </span>
                            {c.low_count > 0 && (
                                <span className="inv-tag">{t('dash.orderCount', { count: c.low_count })}</span>
                            )}
                            <span>{openId === c.id ? '▲' : '▼'}</span>
                        </button>
                        {openId === c.id && (
                            <div className="inv-hist-body">
                                {c.items.map((/** @type {any} */ r, /** @type {number} */ i) => (
                                    <div className={`inv-row ${r.is_low ? 'low' : ''}`} key={i}>
                                        <span className="inv-label">{displayName('inventoryItem', r.item_label)}</span>
                                        {/* 현재 재고와 같은 표현을 쓴다(저울은 빈 통 무게를 뺀 순 무게). */}
                                        <span className="inv-amount">{remainText(r)}</span>
                                    </div>
                                ))}
                                {c.memo && <div className="inv-memo">{t('dash.memo', { memo: c.memo })}</div>}
                            </div>
                        )}
                    </div>
                ))}
            </StatCard>
        </StatsLayout>
    );
}

export default InventoryDashboard;
