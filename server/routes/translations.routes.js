const express = require('express');
const router = express.Router();
const pool = require('../config/db');
const { authenticateToken } = require('../middlewares/auth');
const debugInfo = require('../utils/debugInfo');
const { fail } = require('../utils/apiError');
const { getSetting } = require('../utils/storeSettings');

/** 번역이 하나라도 있는 줄만 {ko, en, vi}로 내려준다. 표·컬럼 이름은 아래 상수뿐이다. */
const SOURCES = [
    ['event', 'events', 'name'],
    ['hygieneItem', 'hygiene_items', 'label'],
    ['slot', 'inventory_slots', 'label'],
    ['slot', 'hygiene_slots', 'label'],
    ['inventoryItem', 'inventory_items', 'name'],
    ['unit', 'inventory_units', 'name'],
];

// 직원 화면과 지난 기록이 '저장된 한국어 값 → 번역'으로 찾아 쓴다(메뉴 이름과 같은 방식).
router.get('/', authenticateToken, async (req, res) => {
    try {
        /** @type {Record<string, {ko: string, en: string|null, vi: string|null}[]>} */
        const out = {};
        for (const [kind, table, col] of SOURCES) {
            const [rows] = await pool.query(
                `SELECT ${col} AS ko, ${col}_en AS en, ${col}_vi AS vi
                 FROM ${table}
                 WHERE ${col}_en IS NOT NULL OR ${col}_vi IS NOT NULL`,
            );
            (out[kind] ??= []).push(.../** @type {any[]} */ (rows));
        }
        const [ko, en, vi] = await Promise.all(
            /** @type {const} */ (['hygieneGuide', 'hygieneGuideEn', 'hygieneGuideVi']).map((k) => getSetting(k)),
        );
        if (ko && (en || vi)) out.guide = [{ ko: ko.value, en: en?.value ?? null, vi: vi?.value ?? null }];
        res.json(out);
    } catch (/** @type {any} */ err) {
        console.error('[🔥 GET /api/translations 에러]', err);
        fail(res, 500, 'translations_load_failed', '번역을 불러오지 못했습니다.', undefined, {
            debug_info: debugInfo(err),
        });
    }
});

module.exports = router;
