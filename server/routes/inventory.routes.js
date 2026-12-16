const express = require('express');
const router = express.Router();
const pool = require('../config/db');
const { authenticateToken } = require('../middlewares/auth');
const debugInfo = require('../utils/debugInfo');
const { loadSlots, slotSql, currentSlot } = require('../utils/inventorySlots');
const { fireAlert } = require('../utils/alerts');
const { latestStatus } = require('../services/inventoryStatus');
const { getScaleMax } = require('../utils/storeSettings');

const { fail } = require('../utils/apiError');
// 직원용 재고 조사 API. 로그인만 하면 누구나 쓴다(역할 무관).
// 품목 설정과 기록 조회는 관리자 전용이라 inventoryAdmin.routes.js에 따로 있다.
router.use(authenticateToken);

const MEASURE_MODES = ['pack', 'each', 'weight'];

/** 품목에서 매번 읽는 칼럼. 기록에 복사해 둘 값들이라 한곳에 모아 둔다. */
const ITEM_COLUMNS = `id, name, measure_mode, count_unit, count_per_pack, base_unit, container_unit,
                      tare_g, low_threshold, sort_order`;

/**
 * 조사할 품목.
 *
 * 환산값(count_per_pack)을 함께 보낸다 — 화면에서 '13봉 = 650개'를 바로 보여주면
 * 숫자를 잘못 적었을 때 알아차리기 쉽다.
 */
async function loadCountItems() {
    const [rows] = await pool.query(
        `SELECT ${ITEM_COLUMNS} FROM inventory_items WHERE is_active = 1 ORDER BY sort_order, name`,
    );
    return rows;
}

// 오늘의 세 회차와 지금 채울 회차.
router.get('/today', async (req, res) => {
    try {
        const items = await loadCountItems();
        const now = await currentSlot();
        const slotKeys = now.slots.map((s) => s.slot_key);

        const [counts] = await pool.query(
            `SELECT id, slot, slot_label, DATE_FORMAT(count_date, '%Y-%m-%d') AS count_date, counted_at,
                    counted_by_id, counted_by_name, memo, is_draft, draft_values, updated_at
             FROM inventory_counts
             WHERE count_date = CURDATE()`,
        );
        /** @type {Record<string, any>} */
        const bySlot = {};
        for (const key of slotKeys) bySlot[key] = null;
        for (const c of counts) bySlot[c.slot] = c;

        // 이미 낸 회차는 적었던 수치까지 함께 보낸다(수정 모드로 열기 위해).
        // 임시 저장도 같은 모양으로 보낸다 — 화면은 둘을 같은 방식으로 채운다. 비워 둔 칸은 null이다.
        for (const key of Object.keys(bySlot)) {
            if (!bySlot[key]) continue;
            const { draft_values: draft, ...count } = bySlot[key];
            if (count.is_draft === 1) {
                bySlot[key] = { ...count, is_draft: true, items: draftRows(draft) };
                continue;
            }
            const [rows] = await pool.query(
                `SELECT item_id, item_label, quantity, spare_count, over_scale, count_unit, measure_mode
                 FROM inventory_count_items
                 WHERE count_id = ?
                 ORDER BY sort_order, id`,
                [count.id],
            );
            bySlot[key] = { ...count, is_draft: false, items: rows };
        }

        // 직전 회차의 수치도 보낸다. 같은 품목이 얼마였는지 옆에 보이면 자리를 헷갈리지 않는다.
        // slot은 'HHMM'이라 문자열 정렬이 곧 시간 순이다(FIELD 목록이 필요 없다).
        // 임시 저장은 비교 기준이 되지 못한다(칸이 비어 있고, 아직 믿을 수 있는 기록도 아니다).
        const [[prev]] = await pool.query(
            `SELECT id, DATE_FORMAT(count_date, '%Y-%m-%d') AS count_date, slot, slot_label
             FROM inventory_counts
             WHERE is_draft = 0
             ORDER BY count_date DESC, slot DESC
             LIMIT 1`,
        );
        /** @type {Record<string, {quantity: number, spare_count: number, over_scale: boolean}>} */
        const previous = {};
        if (prev) {
            const [rows] = await pool.query(
                'SELECT item_id, quantity, spare_count, over_scale FROM inventory_count_items WHERE count_id = ?',
                [prev.id],
            );
            for (const r of rows) {
                if (r.item_id != null) {
                    previous[r.item_id] = {
                        quantity: Number(r.quantity),
                        spare_count: Number(r.spare_count),
                        over_scale: r.over_scale === 1,
                    };
                }
            }
        }

        res.json({
            items,
            slots: bySlot,
            slot_list: now.slots,
            current_slot: now.key,
            current_slot_label: now.label,
            // 저울 최대 무게. 이 이상은 잴 수 없어 화면이 '넘침'으로 받는다.
            scale_max_g: await getScaleMax(),
            // 회차를 정해 둔 매장인데 오늘은 적용되는 회차가 없다(미운영일). 화면이 알려준다.
            off_day: now.offDay,
            previous,
            previous_at: prev ?? null,
        });
    } catch (/** @type {any} */ err) {
        console.error('[🔥 GET /api/inventory/today 에러]', err);
        fail(res, 500, 'count_info_load_failed', '재고 조사 정보를 불러오지 못했습니다.', undefined, {
            debug_info: debugInfo(err),
        });
    }
});

/**
 * 제출된 수치를 저장할 행으로 만든다.
 * 품목 정보는 요청 본문이 아니라 DB에서 읽는다 — 클라이언트가 보낸 환산값을 믿으면
 * 기록을 위조할 수 있고, 관리자가 방금 고친 값과도 어긋난다.
 * 저울 품목은 저울 최대 무게를 넘으면 잴 수 없다(거의 가득 찬 통). 직원이 '넘침'을 누르거나
 * 최대 무게 이상을 적으면 저울 최대 무게를 넣고 over_scale로 표시한다 — '이 이상'이라는 뜻이다.
 * 적은 숫자를 그대로 두지 않는 이유: 저울이 넘치면 화면에 나온 숫자 자체가 믿을 수 없다.
 *
 * @param {any[]} items 조사 대상 품목
 * @param {any} body
 * @param {number} scaleMax 저울 최대 무게(g)
 * @returns {{error: string, code: string, params?: Record<string, string>}|{rows: any[][]}}
 */
function buildCountRows(items, body, scaleMax) {
    const input = Array.isArray(body.items) ? body.items : [];
    /** @type {Map<number, any>} */
    const byId = new Map(input.map((/** @type {any} */ r) => [Number(r.item_id), r]));

    /** @type {any[][]} */
    const rows = [];
    for (const item of items) {
        const raw = byId.get(item.id);
        // 빈 칸은 0이 아니다. Number(null)·Number('')가 0이 되어 '다 떨어졌다'로 기록되지 않게 먼저 거른다.
        let quantity = raw?.quantity == null || raw.quantity === '' ? NaN : Number(raw.quantity);
        const isWeight = item.measure_mode === 'weight';
        const over = isWeight && (raw?.over_scale === true || (Number.isFinite(quantity) && quantity >= scaleMax));
        if (over) quantity = scaleMax;
        if (raw === undefined || !Number.isFinite(quantity) || quantity < 0) {
            return {
                error: `"${item.name}" 수량을 확인해주세요.`,
                code: 'count_quantity_check',
                params: { name: item.name },
            };
        }
        // 저울 품목만 미개봉 여분을 따로 받는다. 저울에는 쓰고 있는 통 하나만 올리기 때문이다.
        // 봉지·개수로 세는 품목은 애초에 안 뜯은 것까지 함께 세므로 여분이라는 개념이 없다.
        let spare = 0;
        if (item.measure_mode === 'weight') {
            spare = Number(raw?.spare_count ?? 0);
            if (!Number.isFinite(spare) || spare < 0) {
                return {
                    error: `"${item.name}" 미개봉 수량을 확인해주세요.`,
                    code: 'count_spare_check',
                    params: { name: item.name },
                };
            }
        }
        rows.push([
            item.id,
            item.name,
            item.measure_mode,
            item.count_unit,
            item.count_per_pack,
            item.base_unit,
            item.tare_g,
            item.low_threshold ?? null,
            quantity,
            spare,
            over ? 1 : 0,
            // 용기 이름도 복사해 둔다. 나중에 '통'을 '봉지'로 바꿔도 지난 기록은 그때 이름 그대로다.
            item.container_unit ?? null,
            item.sort_order,
        ]);
    }
    return { rows };
}

/** 빈 칸이면 null, 숫자가 아니거나 음수면 NaN. @param {any} v */
const numOrNull = (v) => {
    if (v == null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : NaN;
};

/**
 * 임시 저장할 값을 고른다. 적은 칸만 남기고 빈 칸은 비워 둔다 — 0으로 채우면 '다 떨어졌다'가 된다.
 *
 * 확정 기록(buildCountRows)과 달리 품목 정보를 복사해 두지 않고 적은 숫자만 남긴다.
 * 품목 정보는 확정하는 순간의 값으로 buildCountRows가 복사한다. 그사이 관리자가 품목을 고쳐도
 * 확정 기록은 한 시점의 품목 정보로 일관된다.
 *
 * @param {any[]} items 조사 대상 품목
 * @param {any} body
 * @param {number} scaleMax 저울 최대 무게(g)
 * @returns {{error: string, code: string, params?: Record<string, string>}|{values: Record<number, {quantity: number|null, spare: number|null, over: boolean}>}}
 */
function buildDraftValues(items, body, scaleMax) {
    const input = Array.isArray(body.items) ? body.items : [];
    /** @type {Map<number, any>} */
    const byId = new Map(input.map((/** @type {any} */ r) => [Number(r.item_id), r]));

    /** @type {Record<number, {quantity: number|null, spare: number|null, over: boolean}>} */
    const values = {};
    for (const item of items) {
        const raw = byId.get(item.id);
        if (raw === undefined) continue;
        const isWeight = item.measure_mode === 'weight';
        let quantity = numOrNull(raw.quantity);
        const spare = isWeight ? numOrNull(raw.spare_count) : null;
        if (Number.isNaN(quantity))
            return {
                error: `"${item.name}" 수량을 확인해주세요.`,
                code: 'count_quantity_check',
                params: { name: item.name },
            };
        if (Number.isNaN(spare))
            return {
                error: `"${item.name}" 미개봉 수량을 확인해주세요.`,
                code: 'count_spare_check',
                params: { name: item.name },
            };
        // 넘친 통은 확정 기록과 같은 규칙이다. 숫자는 확정할 때 저울 최대 무게로 채운다.
        const over = isWeight && (raw.over_scale === true || (quantity !== null && quantity >= scaleMax));
        if (over) quantity = null;
        if (quantity === null && spare === null && !over) continue;
        values[item.id] = { quantity, spare, over };
    }
    return { values };
}

/**
 * 임시 저장 값을 확정 기록의 품목 행과 같은 모양으로 돌려준다. 화면이 둘을 같은 방식으로 채운다.
 * 품목에서 빠진 칸(비워 둔 칸)은 행이 없고, 행 안의 빈 값은 null이다.
 * @param {string|null} raw
 */
function draftRows(raw) {
    /** @type {Record<string, any>} */
    let values = {};
    try {
        values = JSON.parse(raw ?? '{}') ?? {};
    } catch {
        values = {};
    }
    return Object.entries(values).map(([id, v]) => ({
        item_id: Number(id),
        quantity: v?.quantity ?? null,
        spare_count: v?.spare ?? null,
        over_scale: v?.over ? 1 : 0,
    }));
}

/**
 * 방금 낸 조사에 기준 미달 품목이 있으면 관리자에게 알린다.
 *
 * 같은 회차를 여러 번 고쳐도 내용이 같으면 다시 울리지 않는다(dedupe) —
 * 숫자 하나 고칠 때마다 알림이 가면 사람은 곧 무시하게 된다.
 * 실패해도 제출 자체는 이미 끝났으므로 조용히 삼킨다.
 * @param {import('socket.io').Server} io
 */
async function notifyIfLow(io) {
    try {
        const status = await latestStatus();
        if (!status.count || status.low.length === 0) return;
        const signature = [
            status.count.count_date,
            status.count.slot,
            ...status.low.map((/** @type {any} */ r) => r.item_id).sort(),
        ].join(':');
        await fireAlert(io, 'inventory_low', { dedupeKey: signature });
    } catch (/** @type {any} */ err) {
        console.error('[🔥 재고 조사 직후 알림 실패]', err.message);
    }
}

const COUNT_ITEM_COLUMNS = `(count_id, item_id, item_label, measure_mode, count_unit,
                             count_per_pack, base_unit, tare_g, low_threshold, quantity, spare_count, over_scale,
                             container_unit, sort_order)`;

/**
 * 본문을 저장할 모양으로 만든다. 임시 저장이면 적은 칸만, 제출이면 모든 품목을 요구한다.
 * @param {any[]} items @param {any} body @param {boolean} draft
 */
async function buildBody(items, body, draft) {
    const scaleMax = await getScaleMax();
    const built = draft ? buildDraftValues(items, body, scaleMax) : buildCountRows(items, body, scaleMax);
    const memo =
        String(body.memo ?? '')
            .trim()
            .slice(0, 500) || null;
    return { built, memo };
}

// 회차 제출. (날짜, 회차)에 UNIQUE가 걸려 있어 같은 회차를 두 번 내면 409로 막힌다.
//
// draft: true면 임시 저장이다. 모든 칸을 채우지 못한 채 자리를 비워야 할 때 쓴다.
// 임시 저장은 기록이 아니다 — 현재 재고·조사 기록·주문 필요 알림 어디에도 잡히지 않고,
// 조사 시각 알림도 그 회차를 '아직 안 함'으로 본다. 모든 칸을 채워 제출(PUT)해야 기록이 된다.
// 임시 저장도 그 회차 자리를 차지한다. 이어서 하는 사람은 새로 내지 않고 그 기록을 채운다(PUT).
router.post('/counts', async (req, res) => {
    const draft = req.body.draft === true;
    const items = await loadCountItems().catch(() => null);
    if (!items) return fail(res, 500, 'inventory_items_load_failed', '품목을 불러오지 못했습니다.');
    if (items.length === 0) {
        return fail(res, 400, 'count_no_items', '조사할 품목이 없습니다. 관리자에게 문의하세요.');
    }

    const { built, memo } = await buildBody(items, req.body, draft);
    if ('error' in built) return fail(res, 400, built.code, built.error, built.params);
    if ('values' in built && Object.keys(built.values).length === 0 && !memo) {
        return fail(res, 400, 'count_empty', '입력한 값이 없습니다.');
    }

    const conn = await pool.getConnection();
    try {
        // 회차 목록은 관리자가 정한다. 경계는 이웃한 시각의 가운데로 자동 계산된다.
        const slots = await loadSlots();
        const labelOf = Object.fromEntries(slots.map((sl) => [sl.slot_key, sl.label]));

        await conn.beginTransaction();
        // 회차는 CURDATE()와 같은 문장에서 정한다. 경계 시각에 걸쳐도 날짜·회차·시각이 어긋나지 않는다.
        // 이름은 스냅샷으로 함께 남긴다 — 나중에 관리자가 시각을 바꿔도 지난 기록은 그대로여야 한다.
        const [ins] = await conn.query(
            `INSERT INTO inventory_counts (count_date, slot, slot_label, counted_by_id, counted_by_name, memo,
                                           is_draft, draft_values)
             VALUES (CURDATE(), ${slotSql(slots)}, NULL, ?, ?, ?, ?, ?)`,
            [req.user.id, req.user.name, memo, draft ? 1 : 0, 'values' in built ? JSON.stringify(built.values) : null],
        );
        if ('rows' in built) {
            await conn.query(`INSERT INTO inventory_count_items ${COUNT_ITEM_COLUMNS} VALUES ?`, [
                built.rows.map((r) => [ins.insertId, ...r]),
            ]);
        }
        const [[saved]] = await conn.query('SELECT slot FROM inventory_counts WHERE id = ?', [ins.insertId]);
        await conn.query('UPDATE inventory_counts SET slot_label = ? WHERE id = ?', [
            labelOf[saved.slot] ?? saved.slot,
            ins.insertId,
        ]);
        await conn.commit();

        if (!draft) {
            req.app.get('io').emit('inventory_updated');
            // 조사를 마친 순간 기준 미달 품목이 있으면 바로 알린다. 정해진 시각까지 기다리면
            // 이미 주문할 타이밍을 놓친 뒤일 수 있다.
            void notifyIfLow(req.app.get('io'));
        }
        res.json({ success: true, id: ins.insertId, draft, slot: saved.slot, slot_label: labelOf[saved.slot] });
    } catch (/** @type {any} */ err) {
        await conn.rollback();
        if (err && err.code === 'ER_DUP_ENTRY') {
            return fail(res, 409, 'count_slot_exists', '이 회차 조사가 이미 저장되어 있습니다.');
        }
        console.error('[🔥 POST /api/inventory/counts 에러]', err);
        fail(res, 500, 'count_submit_failed', '재고 조사 제출에 실패했습니다.', undefined, {
            debug_info: debugInfo(err),
        });
    } finally {
        conn.release();
    }
});

// 당일 수정. 지난 날짜는 고치지 못한다 — 재고 기록도 사후에 바뀌면 추이를 믿을 수 없다.
//
// 세 갈래다.
//  - 임시 저장을 다시 임시 저장(draft: true): 적은 값만 바꾼다.
//  - 임시 저장을 제출: 모든 칸이 차 있어야 한다. 이때 비로소 기록이 되므로 제출 시각과
//    제출한 사람을 지금으로 적는다 — 기록에 남는 사람은 숫자를 확인하고 확정한 사람이다.
//  - 제출한 기록을 고침: counted_by와 counted_at은 그대로 둔다(원래 누가 언제 셌는지가 기록의 핵심).
// 제출한 기록을 임시 저장으로 되돌리지는 못한다. 이미 현재 재고와 알림에 쓰인 기록이 사라지게 된다.
router.put('/counts/:id', async (req, res) => {
    const draft = req.body.draft === true;
    const items = await loadCountItems().catch(() => null);
    if (!items) return fail(res, 500, 'inventory_items_load_failed', '품목을 불러오지 못했습니다.');

    const { built, memo } = await buildBody(items, req.body, draft);
    if ('error' in built) return fail(res, 400, built.code, built.error, built.params);

    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        // 두 사람이 같은 임시 저장을 동시에 제출하지 않도록 잠근다.
        const [[row]] = await conn.query(
            'SELECT id, is_draft, count_date = CURDATE() AS is_today FROM inventory_counts WHERE id = ? FOR UPDATE',
            [req.params.id],
        );
        if (!row) {
            await conn.rollback();
            return fail(res, 404, 'count_not_found', '조사 기록을 찾을 수 없습니다.');
        }
        if (row.is_today !== 1) {
            await conn.rollback();
            return fail(res, 403, 'count_edit_today_only', '오늘 조사만 수정할 수 있습니다.');
        }

        if ('values' in built) {
            if (row.is_draft !== 1) {
                await conn.rollback();
                return fail(res, 409, 'count_draft_after_submit', '이미 제출된 조사는 임시 저장할 수 없습니다.');
            }
            await conn.query('UPDATE inventory_counts SET memo = ?, draft_values = ? WHERE id = ?', [
                memo,
                JSON.stringify(built.values),
                row.id,
            ]);
            await conn.commit();
            return res.json({ success: true, draft: true });
        }

        if (row.is_draft === 1) {
            await conn.query(
                `UPDATE inventory_counts
                 SET is_draft = 0, draft_values = NULL, memo = ?,
                     counted_at = NOW(), counted_by_id = ?, counted_by_name = ?
                 WHERE id = ?`,
                [memo, req.user.id, req.user.name, row.id],
            );
        } else {
            await conn.query('UPDATE inventory_counts SET memo = ? WHERE id = ?', [memo, row.id]);
        }
        // 품목이 추가·은퇴했을 수 있어 부분 수정 대신 통째로 다시 쓴다.
        await conn.query('DELETE FROM inventory_count_items WHERE count_id = ?', [row.id]);
        await conn.query(`INSERT INTO inventory_count_items ${COUNT_ITEM_COLUMNS} VALUES ?`, [
            built.rows.map((r) => [row.id, ...r]),
        ]);
        await conn.commit();

        req.app.get('io').emit('inventory_updated');
        void notifyIfLow(req.app.get('io'));
        res.json({ success: true, draft: false, finalized: row.is_draft === 1 });
    } catch (/** @type {any} */ err) {
        await conn.rollback();
        console.error(`[🔥 PUT /api/inventory/counts/${req.params.id} 에러]`, err);
        fail(res, 500, 'count_update_failed', '재고 조사 수정에 실패했습니다.', undefined, {
            debug_info: debugInfo(err),
        });
    } finally {
        conn.release();
    }
});

// 임시 저장 버리기. 제출한 기록은 지우지 못한다(기록은 고칠 수만 있다).
// 예전 회차에 임시 저장이 남아 있는데 새로 세고 싶을 때 쓴다.
router.delete('/counts/:id', async (req, res) => {
    try {
        const [del] = await pool.query(
            'DELETE FROM inventory_counts WHERE id = ? AND is_draft = 1 AND count_date = CURDATE()',
            [req.params.id],
        );
        if (del.affectedRows === 0) {
            return fail(res, 404, 'draft_missing', '지울 임시 저장이 없습니다.');
        }
        res.json({ success: true });
    } catch (/** @type {any} */ err) {
        console.error(`[🔥 DELETE /api/inventory/counts/${req.params.id} 에러]`, err);
        fail(res, 500, 'draft_delete_failed', '임시 저장을 지우지 못했습니다.', undefined, {
            debug_info: debugInfo(err),
        });
    }
});

module.exports = router;
module.exports.MEASURE_MODES = MEASURE_MODES;
