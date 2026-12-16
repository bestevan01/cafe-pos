const express = require('express');
const router = express.Router();
const pool = require('../config/db');
const { authenticateToken, requireAdmin } = require('../middlewares/auth');
const debugInfo = require('../utils/debugInfo');
const { kstDate } = require('../utils/kstDate');
const { HYGIENE_CATEGORIES } = require('../utils/hygieneCategories');
const { hygieneSlots, loadPlans, LEGACY_PLAN } = require('../utils/hygieneSlots');
const { getSetting, setSetting } = require('../utils/storeSettings');

const { fail } = require('../utils/apiError');
const { appendTranslations } = require('../utils/translation');
// 위생 점검 관리자 API — 체크리스트 항목 편집. 이 라우터는 전부 관리자 전용.
router.use(authenticateToken, requireAdmin);

const MAX_LABEL = 200;

/** 목록에 없는 분류가 오면 '기타'로 떨어뜨린다. 클라이언트가 드롭다운이라 정상 경로에서는 발생하지 않는다. */
const normalizeCategory = (/** @type {any} */ c) => (HYGIENE_CATEGORIES.includes(String(c)) ? String(c) : '기타');

/** 앞뒤 공백을 털고 길이를 자른다. 빈 문자열이면 null. */
const clean = (/** @type {any} */ v, /** @type {number} */ max) => {
    const s = String(v ?? '').trim();
    return s ? s.slice(0, max) : null;
};

// 편집 화면은 은퇴한 항목도 봐야 한다(되살릴 수 있어야 하므로).
router.get('/items', async (req, res) => {
    try {
        const [rows] = await pool.query(
            `SELECT id, label, label_en, label_vi, category, sort_order, is_active
             FROM hygiene_items
             ORDER BY is_active DESC, sort_order, id`,
        );
        res.json(rows);
    } catch (/** @type {any} */ err) {
        console.error('[🔥 GET /api/admin/hygiene/items 에러]', err);
        fail(res, 500, 'items_load_failed', '항목을 불러오지 못했습니다.', undefined, { debug_info: debugInfo(err) });
    }
});

router.post('/items', async (req, res) => {
    const label = clean(req.body.label, MAX_LABEL);
    if (!label) return fail(res, 400, 'hygiene_label_required', '점검 문구를 입력하세요.');
    const category = normalizeCategory(req.body.category);
    try {
        // 새 항목은 항상 맨 뒤로. 순서를 비워두면 0이 몰려 정렬이 뒤섞인다.
        const [[{ next }]] = await pool.query('SELECT IFNULL(MAX(sort_order), 0) + 1 AS next FROM hygiene_items');
        const [result] = await pool.query('INSERT INTO hygiene_items (label, category, sort_order) VALUES (?, ?, ?)', [
            label,
            category,
            next,
        ]);
        res.json({ success: true, id: result.insertId });
    } catch (/** @type {any} */ err) {
        console.error('[🔥 POST /api/admin/hygiene/items 에러]', err);
        fail(res, 500, 'item_add_failed', '항목 추가에 실패했습니다.', undefined, { debug_info: debugInfo(err) });
    }
});

router.patch('/items/:id', async (req, res) => {
    const { id } = req.params;
    /** @type {string[]} */ const sets = [];
    /** @type {any[]} */ const vals = [];

    if (req.body.label !== undefined) {
        const label = clean(req.body.label, MAX_LABEL);
        if (!label) return fail(res, 400, 'hygiene_label_required', '점검 문구를 입력하세요.');
        sets.push('label = ?');
        vals.push(label);
    }
    if (req.body.category !== undefined) {
        sets.push('category = ?');
        vals.push(normalizeCategory(req.body.category));
    }
    if (req.body.is_active !== undefined) {
        sets.push('is_active = ?');
        vals.push(req.body.is_active ? 1 : 0);
    }
    appendTranslations(req.body, ['label_en', 'label_vi'], MAX_LABEL, sets, vals);
    if (sets.length === 0) return fail(res, 400, 'nothing_to_change', '변경할 내용이 없습니다.');

    try {
        await pool.query(`UPDATE hygiene_items SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]);
        res.json({ success: true });
    } catch (/** @type {any} */ err) {
        console.error('[🔥 PATCH /api/admin/hygiene/items/:id 에러]', err);
        fail(res, 500, 'item_update_failed', '항목 수정에 실패했습니다.', undefined, { debug_info: debugInfo(err) });
    }
});

// 순서 일괄 저장. [id, id, ...] 순서대로 sort_order를 다시 매긴다.
router.put('/items/order', async (req, res) => {
    const ids = Array.isArray(req.body.ids) ? req.body.ids : null;
    if (!ids || ids.length === 0) return fail(res, 400, 'order_missing', '순서 정보가 없습니다.');

    const conn = await pool.getConnection();
    try {
        // 한 항목이라도 실패하면 순서가 절반만 바뀐 채 남는다. 트랜잭션으로 묶는다.
        await conn.beginTransaction();
        for (let i = 0; i < ids.length; i++) {
            await conn.query('UPDATE hygiene_items SET sort_order = ? WHERE id = ?', [i + 1, ids[i]]);
        }
        await conn.commit();
        res.json({ success: true });
    } catch (/** @type {any} */ err) {
        await conn.rollback();
        console.error('[🔥 PUT /api/admin/hygiene/items/order 에러]', err);
        fail(res, 500, 'order_save_failed', '순서 저장에 실패했습니다.', undefined, { debug_info: debugInfo(err) });
    } finally {
        conn.release();
    }
});

// 삭제는 소프트 삭제(is_active = 0)다.
// 진짜 지우면 과거 기록의 item_id가 NULL이 되어 "이 항목의 지난 6개월 추이" 같은 조회가 끊긴다.
// 기록에 문구 자체는 복사돼 있으므로 보고서가 깨지지는 않지만, 항목 단위 추적을 잃는다.
router.delete('/items/:id', async (req, res) => {
    try {
        await pool.query('UPDATE hygiene_items SET is_active = 0 WHERE id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (/** @type {any} */ err) {
        console.error('[🔥 DELETE /api/admin/hygiene/items/:id 에러]', err);
        fail(res, 500, 'item_delete_failed', '항목 삭제에 실패했습니다.', undefined, { debug_info: debugInfo(err) });
    }
});

// ============================================================
// 점검 기록 조회
// ============================================================

/** 'YYYY-MM-DD'만 통과시킨다. 아니면 null → 호출부에서 기본값으로 대체. */
const asDate = (/** @type {any} */ v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? String(v) : null);

router.get('/checks', async (req, res) => {
    // 기본 구간은 최근 30일. 범위를 안 주면 전체를 긁어와 점점 느려진다.
    // 한국 날짜로 잡는다 — 프로세스 시간대(배포 서버는 UTC)로 뽑으면 오전 9시 전에는
    // 전날이 나와, 그날 아침에 낸 점검이 기본 구간에서 빠진다.
    const to = asDate(req.query.to) ?? kstDate();
    const from = asDate(req.query.from) ?? kstDate(-29);
    try {
        const [rows] = await pool.query(
            // check_date는 '순간'이 아니라 달력 날짜다. Date 객체로 내보내면 JSON에서 UTC 순간이 되고,
            // 보는 쪽 타임존에 따라 하루 어긋난다. 문자열로 고정해 타임존을 아예 개입시키지 않는다.
            `SELECT c.id,
                    DATE_FORMAT(c.check_date, '%Y-%m-%d') AS check_date,
                    c.slot,
                    c.slot_label,
                    c.checked_at,
                    c.checked_by_name,
                    c.memo,
                    COUNT(r.id)                              AS total,
                    SUM(r.status = 'ok')                     AS ok_count,
                    SUM(r.status = 'fail')                   AS fail_count,
                    SUM(r.status = 'na')                     AS na_count
             FROM hygiene_checks c
                      LEFT JOIN hygiene_check_results r ON r.check_id = c.id
             WHERE c.check_date BETWEEN ? AND ?
             GROUP BY c.id
             -- 같은 날은 먼저 낸 회차가 먼저 오도록. 화면이 날짜로 묶어 보여준다.
             ORDER BY c.check_date DESC, c.checked_at ASC`,
            [from, to],
        );
        // 미흡 내역은 보고서에 반드시 들어간다. 기록마다 상세를 따로 부르면 한 달치에 수십 번 왕복하므로
        // 구간 전체의 미흡만 한 번에 가져와 붙인다(미흡은 건수가 적어 통째로 실어도 가볍다).
        const [fails] = await pool.query(
            `SELECT r.check_id, r.item_label, r.item_category, r.note
             FROM hygiene_check_results r
                      JOIN hygiene_checks c ON c.id = r.check_id
             WHERE c.check_date BETWEEN ? AND ?
               AND r.status = 'fail'
             ORDER BY c.check_date, r.sort_order, r.id`,
            [from, to],
        );
        /** @type {Map<number, any[]>} */
        const byCheck = new Map();
        for (const f of fails) {
            const list = byCheck.get(f.check_id);
            if (list) list.push(f);
            else byCheck.set(f.check_id, [f]);
        }

        // 수정 이력도 보고서에 들어간다. 미흡 내역과 같은 이유로 한 번에 가져와 붙인다 —
        // 기록마다 상세를 부르면 한 달치에 수십 번 왕복한다. 수정은 드물어 통째로 실어도 가볍다.
        const [edits] = await pool.query(
            `SELECT e.check_id, e.edited_by_name, e.edited_at, e.changes
             FROM hygiene_check_edits e
                      JOIN hygiene_checks c ON c.id = e.check_id
             WHERE c.check_date BETWEEN ? AND ?
             ORDER BY e.edited_at, e.id`,
            [from, to],
        );
        /** @type {Map<number, any[]>} */
        const editsByCheck = new Map();
        for (const e of edits) {
            const row = {
                edited_by_name: e.edited_by_name,
                edited_at: e.edited_at,
                changes: (() => {
                    try {
                        return JSON.parse(e.changes);
                    } catch {
                        return null; // 형식이 깨졌어도 '누가 언제 고쳤는지'는 살려 보낸다
                    }
                })(),
            };
            const list = editsByCheck.get(e.check_id);
            if (list) list.push(row);
            else editsByCheck.set(e.check_id, [row]);
        }

        // 날짜마다 '해야 했던 회차'를 그날 기준으로 그리기 위한 이력(소급 방지, utils/hygieneSlots.js).
        const plans = await loadPlans(from, to);

        res.json({
            from,
            to,
            plans,
            default_plan: LEGACY_PLAN,
            checks: rows.map((/** @type {any} */ r) => ({
                ...r,
                fails: byCheck.get(r.id) ?? [],
                edits: editsByCheck.get(r.id) ?? [],
            })),
        });
    } catch (/** @type {any} */ err) {
        console.error('[🔥 GET /api/admin/hygiene/checks 에러]', err);
        fail(res, 500, 'hygiene_records_load_failed', '점검 기록을 불러오지 못했습니다.', undefined, {
            debug_info: debugInfo(err),
        });
    }
});

router.get('/checks/:id', async (req, res) => {
    try {
        const [[check]] = await pool.query(
            `SELECT id, slot, slot_label, DATE_FORMAT(check_date, '%Y-%m-%d') AS check_date, checked_at,
                    checked_by_id, checked_by_name, memo
             FROM hygiene_checks
             WHERE id = ?`,
            [req.params.id],
        );
        if (!check) return fail(res, 404, 'hygiene_record_not_found', '해당 점검 기록이 없습니다.');

        // 수정 이력. 고친 사실이 남아야 감사 기록으로 의미가 있다.
        const [edits] = await pool.query(
            `SELECT edited_by_name, edited_at, changes
             FROM hygiene_check_edits
             WHERE check_id = ?
             ORDER BY edited_at`,
            [req.params.id],
        );
        // changes는 TEXT에 담긴 JSON이다. 화면이 그리기 쉽도록 여기서 풀어서 내보낸다.
        check.edits = edits.map((/** @type {any} */ e) => ({
            edited_by_name: e.edited_by_name,
            edited_at: e.edited_at,
            changes: (() => {
                try {
                    return JSON.parse(e.changes);
                } catch {
                    return null; // 형식이 깨졌어도 '누가 언제 고쳤는지'는 살려 보낸다
                }
            })(),
        }));
        // 항목 문구는 결과 행에 복사돼 있다. hygiene_items를 조인하지 않는 이유가 이것 —
        // 그날 점검한 문구 그대로 보여야 하고, 이후 항목이 바뀌어도 영향받으면 안 된다.
        const [results] = await pool.query(
            `SELECT id, item_id, item_label, item_category, sort_order, status, note
             FROM hygiene_check_results
             WHERE check_id = ?
             ORDER BY sort_order, id`,
            [req.params.id],
        );
        // 사진은 목록이 아니라 상세에서만 붙인다. 목록에 실으면 안 볼 기록의 사진까지 조회하게 된다.
        // 지운 사진('removed')도 함께 내려보낸다 — 직원 화면에서는 사라지지만
        // 관리자에게는 '누가 언제 지웠는지'와 함께 남아야 감사 기록이 된다.
        const [photos] = await pool.query(
            `SELECT id, item_id, bytes, content_type, width, height, status, removed_at, removed_by_name
             FROM hygiene_check_photos
             WHERE check_id = ? AND status IN ('ready', 'removed')
             ORDER BY id`,
            [req.params.id],
        );
        res.json({ ...check, results, photos });
    } catch (/** @type {any} */ err) {
        console.error('[🔥 GET /api/admin/hygiene/checks/:id 에러]', err);
        fail(res, 500, 'hygiene_records_load_failed', '점검 기록을 불러오지 못했습니다.', undefined, {
            debug_info: debugInfo(err),
        });
    }
});

// ============================================================
// 점검 회차 — 재고 조사와 같은 공통 모듈(utils/slotSchedule.js)
// ============================================================
router.use('/slots', hygieneSlots.router);

// ============================================================
// 점검 안내 문구 — 매장별 지침(예: 누가 점검하는지)을 직원 점검 화면 위에 보여준다.
// ============================================================
router.get('/guide', async (req, res) => {
    try {
        const [ko, en, vi] = await Promise.all([
            getSetting('hygieneGuide'),
            getSetting('hygieneGuideEn'),
            getSetting('hygieneGuideVi'),
        ]);
        res.json({ ...(ko ?? { value: '' }), value_en: en?.value ?? '', value_vi: vi?.value ?? '' });
    } catch (/** @type {any} */ err) {
        console.error('[🔥 GET /api/admin/hygiene/guide 에러]', err);
        fail(res, 500, 'guide_load_failed', '안내 문구를 불러오지 못했습니다.', undefined, {
            debug_info: debugInfo(err),
        });
    }
});

router.put('/guide', async (req, res) => {
    try {
        await setSetting('hygieneGuide', req.body.value, req.user.name);
        // 번역 칸은 보내온 경우에만 바꾼다(옛 화면이 value만 보내도 지워지지 않게).
        if (req.body.value_en !== undefined) await setSetting('hygieneGuideEn', req.body.value_en, req.user.name);
        if (req.body.value_vi !== undefined) await setSetting('hygieneGuideVi', req.body.value_vi, req.user.name);
        res.json({ success: true });
    } catch (/** @type {any} */ err) {
        console.error('[🔥 PUT /api/admin/hygiene/guide 에러]', err);
        fail(res, 500, 'guide_save_failed', '안내 문구를 저장하지 못했습니다.', undefined, {
            debug_info: debugInfo(err),
        });
    }
});

module.exports = router;
