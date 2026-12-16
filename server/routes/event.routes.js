const express = require('express');
const router = express.Router();
const pool = require('../config/db');
const { authenticateToken, requireAdmin } = require('../middlewares/auth');
const debugInfo = require('../utils/debugInfo');

const { fail } = require('../utils/apiError');
const { cleanTranslation, appendTranslations } = require('../utils/translation');
router.get('/', authenticateToken, async (req, res) => {
    try {
        const query = `
            SELECT id,
                   name,
                   name_en,
                   name_vi,
                   type,
                   discount_amount,
                   daily_limit,
                   target_menus,
                   is_active,
                   IF(last_used_date = CURDATE(), used_count, 0) AS used_count
            FROM events
            ORDER BY id DESC
        `;
        const [rows] = await pool.query(query);
        res.json(rows);
    } catch (/** @type {any} */ err) {
        console.error(`[🔥 GET /api/events 에러]`, err);
        fail(res, 500, 'events_load_failed', '이벤트 조회에 실패했습니다.', undefined, { debug_info: debugInfo(err) });
    }
});

router.post('/', authenticateToken, requireAdmin, async (req, res) => {
    const { name, type, discount_amount, daily_limit, target_menus, is_active } = req.body;
    if (!name || !['free', 'discount'].includes(type)) {
        return fail(res, 400, 'event_input_invalid', '이벤트 이름과 유형(무료/할인)을 올바르게 입력해주세요.');
    }
    try {
        const [result] = await pool.query(
            'INSERT INTO events (name, name_en, name_vi, type, discount_amount, daily_limit, target_menus, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [
                name,
                cleanTranslation(req.body.name_en, 255),
                cleanTranslation(req.body.name_vi, 255),
                type,
                discount_amount || 0,
                daily_limit || null,
                target_menus || 'all',
                is_active ? 1 : 0,
            ],
        );
        res.json({ success: true, id: result.insertId });
    } catch (/** @type {any} */ err) {
        console.error(`[🔥 POST /api/events 에러]`, err);
        fail(res, 500, 'event_add_failed', '이벤트 등록에 실패했습니다.', undefined, { debug_info: debugInfo(err) });
    }
});

router.patch('/:id/toggle', authenticateToken, requireAdmin, async (req, res) => {
    const { id } = req.params;
    const { is_active } = req.body;
    try {
        await pool.query('UPDATE events SET is_active = ? WHERE id = ?', [is_active ? 1 : 0, id]);
        req.app.get('io').emit('events_updated');
        res.json({ success: true });
    } catch (/** @type {any} */ err) {
        console.error(`[🔥 PATCH /api/events/${id} 에러]`, err);
        fail(res, 500, 'event_status_failed', '이벤트 상태 변경에 실패했습니다.', undefined, {
            debug_info: debugInfo(err),
        });
    }
});

// 이벤트 이름의 번역만 고친다. 한국어 이름은 바꾸지 않는다.
router.patch('/:id/translations', authenticateToken, requireAdmin, async (req, res) => {
    const { id } = req.params;
    /** @type {string[]} */ const fields = [];
    /** @type {any[]} */ const values = [];
    appendTranslations(req.body, ['name_en', 'name_vi'], 255, fields, values);
    if (fields.length === 0) return fail(res, 400, 'nothing_to_change', '변경할 내용이 없습니다.');
    try {
        await pool.query(`UPDATE events SET ${fields.join(', ')} WHERE id = ?`, [...values, id]);
        req.app.get('io').emit('events_updated');
        res.json({ success: true });
    } catch (/** @type {any} */ err) {
        console.error(`[🔥 PATCH /api/events/${id}/translations 에러]`, err);
        fail(res, 500, 'item_update_failed', '항목 수정에 실패했습니다.', undefined, { debug_info: debugInfo(err) });
    }
});

router.delete('/:id', authenticateToken, requireAdmin, async (req, res) => {
    const { id } = req.params;
    try {
        await pool.query('DELETE FROM events WHERE id = ?', [id]);
        req.app.get('io').emit('events_updated');
        res.json({ success: true });
    } catch (/** @type {any} */ err) {
        console.error(`[🔥 DELETE /api/events/${id} 에러]`, err);
        fail(res, 500, 'event_delete_failed', '이벤트 삭제에 실패했습니다.', undefined, { debug_info: debugInfo(err) });
    }
});

module.exports = router;
