const { fail } = require('../utils/apiError');

/**
 * @param {any} err
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
module.exports = (err, req, res, next) => {
    console.error('[🚨 전역 에러 발생]', err);
    fail(res, 500, 'internal_error', '서버 내부 오류가 발생했습니다.');
};
