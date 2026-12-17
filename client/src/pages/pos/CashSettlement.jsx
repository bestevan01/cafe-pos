import { useState, useEffect, useMemo, useCallback } from 'react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n';
import { formatNumber, formatWon } from '../../i18n/format';
import { apiErrorMessage } from '../../i18n/apiError';
import { socket, onResync } from '../../utils/socket';
import { debounce } from '../../utils/debounce';
import { useNotification } from '../../hooks/useNotification';

// 💵 화폐 단위 정의 (5만원 ~ 10원)
const MONEY_TYPES = [50000, 10000, 5000, 1000, 500, 100, 50, 10];

/**
 * @param {object} props
 * @param {() => void} props.onClose
 */
function CashSettlement({ onClose }) {
    const { t } = useTranslation('settlement');
    const { t: tc } = useTranslation('common');
    const { notify, confirm } = useNotification();
    // ---------------------------------------------------------
    // [1] 상태 관리 (State)
    // ---------------------------------------------------------
    const [step, setStep] = useState('loading'); // loading, open, close, done
    // 전산상 데이터 (오픈 시재 + 매출)
    const [calcData, setCalcData] = useState(/** @type {import('../../types').SettlementCalc|null} */ (null));
    // 전날 마감 금액
    const [prevClosing, setPrevClosing] = useState(/** @type {number|null} */ (null));

    // 화폐별 개수 상태
    const [counts, setCounts] = useState(
        /** @type {Record<number, number>} */ ({
            50000: 0,
            10000: 0,
            5000: 0,
            1000: 0,
            500: 0,
            100: 0,
            50: 0,
            10: 0,
        }),
    );

    // ---------------------------------------------------------
    // [2] 계산 로직 (Memo)
    // ---------------------------------------------------------
    // 총액 자동 계산
    const totalAmount = useMemo(() => {
        return MONEY_TYPES.reduce((acc, type) => acc + type * (counts[type] || 0), 0);
    }, [counts]);

    // ---------------------------------------------------------
    // [3] API 및 데이터 처리
    // ---------------------------------------------------------
    const getAuthHeader = () => ({
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
    });

    const fetchCalcData = useCallback(async () => {
        try {
            const res = await axios.get('/api/settlements/calc', getAuthHeader());
            setCalcData(res.data);
            setStep('close');
        } catch {
            notify(i18n.t('settlement:pos.noOpenRecord'), { icon: '⚠️' });
            setStep('open');
        }
    }, [notify]);

    useEffect(() => {
        axios
            .get('/api/settlements/status', getAuthHeader())
            .then((res) => {
                if (res.data.status === 'not_opened') {
                    setStep('open');
                    const safeAmount = Number(res.data.prevClosing) || 0;
                    setPrevClosing(safeAmount);
                } else if (res.data.status === 'opened') {
                    void fetchCalcData();
                } else {
                    setStep('done');
                }
            })
            .catch((err) => {
                console.error(err);
                notify(i18n.t('settlement:pos.loadError'), { icon: '⚠️' });
            });
    }, [fetchCalcData, notify]);

    // ---------------------------------------------------------
    // [4] 이벤트 핸들러 (오픈/마감)
    // ---------------------------------------------------------
    /**
     * @param {number} type  화폐 단위
     * @param {string} value  입력값
     */
    const handleCountChange = (type, value) => {
        let numValue = parseInt(value) || 0;
        if (numValue < 0) numValue = 0;
        setCounts((prev) => ({ ...prev, [type]: numValue }));
    };

    const handleOpen = async () => {
        if (totalAmount === 0 && !(await confirm(t('pos.zeroConfirm'), { confirmText: t('pos.openButton') }))) return;

        if (prevClosing !== null && totalAmount !== prevClosing) {
            const diff = totalAmount - prevClosing;
            const msg = t('pos.mismatchMessage', {
                prev: formatWon(prevClosing),
                current: formatWon(totalAmount),
                diff: formatWon(diff),
            });
            if (!(await confirm(msg, { title: t('pos.mismatchTitle'), confirmText: t('pos.forceOpen'), danger: true })))
                return;
        }

        try {
            await axios.post('/api/settlements/open', { amount: totalAmount }, getAuthHeader());
            notify(t('pos.opened', { amount: formatWon(totalAmount) }), { icon: '✅' });
            onClose();
        } catch (/** @type {any} */ err) {
            notify(apiErrorMessage(err, t('pos.openFailed')), { icon: '⚠️' });
        }
    };

    // 마감 화면에 머무는 동안 현금 주문이 들어오면 전산 금액을 다시 받아온다.
    useEffect(() => {
        if (step !== 'close') return undefined;
        const refresh = debounce(() => void fetchCalcData());
        socket.on('sales_updated', refresh.run);
        // 연결이 끊긴 동안 온 신호는 다시 오지 않는다. 돌아오면 다시 받는다(utils/socket.js).
        const offResync = onResync(refresh.run);
        return () => {
            offResync();
            refresh.cancel();
            socket.off('sales_updated', refresh.run);
        };
    }, [step, fetchCalcData]);

    const handleClose = async () => {
        if (!calcData) return;

        // 현금을 세는 동안 들어온 주문이 있을 수 있다. 확인 창을 띄우기 전에 다시 받아와,
        // 캐셔가 보는 차액과 서버가 기록할 차액을 맞춘다.
        // (서버도 마감 시 스스로 다시 계산하므로 장부 자체는 이 조회와 무관하게 정확하다)
        let latest = calcData;
        try {
            const res = await axios.get('/api/settlements/calc', getAuthHeader());
            latest = res.data;
            setCalcData(res.data);
        } catch {
            // 못 받아오면 화면에 있던 값으로 진행한다. 어차피 장부는 서버가 다시 센다.
        }

        const expected = latest.expected;
        const diff = totalAmount - expected;

        if (diff !== 0) {
            if (
                !(await confirm(
                    t('pos.closeMismatchMessage', {
                        expected: formatWon(expected),
                        actual: formatWon(totalAmount),
                        diff: formatWon(diff),
                    }),
                    {
                        title: t('pos.closeMismatchTitle'),
                        confirmText: t('pos.closeButton'),
                    },
                ))
            )
                return;
        }

        try {
            await axios.post(
                '/api/settlements/close',
                // 매출과 차액은 서버가 직접 계산한다. 창을 열어 둔 사이 주문이 더 들어와도
                // 옛 숫자가 장부에 남지 않는다.
                { closingAmount: totalAmount },
                getAuthHeader(),
            );
            notify(t('pos.closed'), { icon: '🔒' });
            onClose();
        } catch (/** @type {any} */ err) {
            notify(apiErrorMessage(err, t('pos.closeFailed')), { icon: '⚠️' });
        }
    };

    // ---------------------------------------------------------
    // [5] 렌더링 (Render)
    // ---------------------------------------------------------
    const renderMoneyInputs = () => (
        <div className="cs-grid">
            {MONEY_TYPES.map((type) => (
                <div key={type} className="cs-input-row">
                    <span className="cs-label">{formatWon(type)}</span>
                    <span style={{ margin: '0 5px', color: 'var(--text-secondary)' }}>x</span>
                    <input
                        type="number"
                        min="0"
                        value={counts[type] || ''}
                        onChange={(e) => handleCountChange(type, e.target.value)}
                        placeholder="0"
                        className="cs-mini-input"
                    />
                    <span style={{ margin: '0 5px', color: 'var(--text-secondary)' }}>=</span>
                    <span className="cs-sub-total">{formatNumber(type * (counts[type] || 0))}</span>
                </div>
            ))}
            <div className="cs-total-row">
                {t('pos.total')}
                <span className="cs-total-val">{formatWon(totalAmount)}</span>
            </div>
        </div>
    );

    if (step === 'loading') return null;

    return (
        <div className="cs-overlay">
            <style>
                {`
                /* 모달 오버레이 */
                .cs-overlay { position: fixed; top: 0; left: 0; right: 0; bottom: 0; background-color: rgba(0, 0, 0, 0.6); display: flex; justify-content: center; align-items: center; z-index: 10000; backdrop-filter: blur(3px); }
                
                /* 모달 카드 */
                .cs-modal { background-color: var(--card-bg, #fff); padding: 20px; border-radius: var(--radius-lg); width: 90%; max-width: 380px; text-align: center; box-shadow: 0 10px 30px rgba(0, 0, 0, 0.2); max-height: 90vh; overflow-y: auto; border: 1px solid var(--border-color, transparent); box-sizing: border-box; color: var(--text-primary, #333); display: flex; flex-direction: column; gap: 12px; }
                .cs-title { margin: 0; font-size: 1.4rem; color: var(--text-primary, #333); }
                .cs-desc { margin: 0; color: var(--text-secondary, #666); font-size: 0.9rem; }
                
                /* 정보 박스 */
                .cs-info-box { background-color: var(--bg-color, #f8f9fa); padding: 12px; border-radius: var(--radius-md); text-align: left; font-size: 0.9rem; border: 1px solid var(--border-color, #ddd); }
                .cs-row { display: flex; justify-content: space-between; margin-bottom: 6px; color: var(--text-primary, #333); }
                
                /* 계산기 그리드 */
                .cs-grid { background-color: var(--bg-color, #f1f3f5); padding: 12px 15px; border-radius: var(--radius-md); border: 1px solid var(--border-color, #ddd); }
                .cs-input-row { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; font-size: 0.95rem; }
                .cs-label { min-width: 70px; white-space: nowrap; text-align: right; font-weight: bold; color: var(--text-primary, #495057); }
                .cs-mini-input { width: 60px; padding: 4px; border-radius: var(--radius-sm); border: 1px solid var(--border-color, #ced4da); text-align: center; font-size: 1rem; background-color: var(--card-bg, #fff); color: var(--text-primary, #333); outline: none; transition: border-color 0.2s; }
                .cs-mini-input:focus { border-color: var(--accent); }
                .cs-sub-total { width: 75px; text-align: right; color: var(--text-secondary, #868e96); }
                .cs-total-row { margin-top: 10px; border-top: 2px dashed var(--border-color, #ced4da); padding-top: 10px; display: flex; justify-content: space-between; align-items: center; font-weight: bold; color: var(--text-primary, #333); }
                .cs-total-val { color: var(--accent); font-size: 1.3rem; }

                /* 버튼 스타일 */
                .btn-base, .btn-cancel { width: 100%; padding: 14px; border: none; border-radius: var(--radius-md); font-size: 1.05rem; cursor: pointer; font-weight: bold; transition: transform 0.1s; color: white; }
                .btn-base:active, .btn-cancel:active { transform: scale(0.97); }
                .btn-open { background-color: var(--accent); }
                .btn-finish { background-color: var(--success); }
                .btn-cancel { background-color: var(--danger); margin-top: 5px; }

                /* 다크모드 대응 */
                [data-theme='dark'] .cs-info-box, [data-theme='dark'] .cs-grid { background-color: rgba(255, 255, 255, 0.05); }
                `}
            </style>

            <div className="cs-modal">
                <h2 className="cs-title">{t('pos.title')}</h2>

                {/* --- [상황 1: 오픈] --- */}
                {step === 'open' && (
                    <>
                        <p className="cs-desc">{t('pos.openDesc')}</p>
                        {prevClosing !== null && (
                            <div
                                style={{
                                    fontSize: '0.9rem',
                                    color: 'var(--danger)',
                                    fontWeight: 'bold',
                                    backgroundColor: 'var(--danger-bg)',
                                    padding: '8px',
                                    borderRadius: 'var(--radius-sm)',
                                }}
                            >
                                {t('pos.prevClosing', { amount: formatWon(prevClosing) })}
                            </div>
                        )}
                        {renderMoneyInputs()}
                        <button onClick={handleOpen} className="btn-base btn-open">
                            {t('pos.startOpen')}
                        </button>
                        <button onClick={onClose} className="btn-cancel">
                            {t('pos.cancelClose')}
                        </button>
                    </>
                )}

                {/* --- [상황 2: 마감] --- */}
                {step === 'close' && calcData && (
                    <>
                        <div className="cs-info-box">
                            <div className="cs-row">
                                <span>{t('pos.openingCash')}</span>
                                <span>{formatWon(calcData.opening)}</span>
                            </div>
                            <div className="cs-row">
                                <span>{t('pos.cashSales')}</span>
                                <span>{formatWon(calcData.sales)}</span>
                            </div>
                            <hr
                                style={{ margin: '8px 0', border: 'none', borderTop: '1px solid var(--border-color)' }}
                            />
                            <div className="cs-row" style={{ fontWeight: 'bold', color: 'var(--accent)' }}>
                                <span>{t('pos.expectedTotal')}</span>
                                <span>{formatWon(calcData.expected)}</span>
                            </div>
                        </div>
                        <p className="cs-desc">{t('pos.countDesc')}</p>
                        {renderMoneyInputs()}

                        <div
                            style={{
                                padding: '10px',
                                borderRadius: 'var(--radius-md)',
                                backgroundColor:
                                    totalAmount - calcData.expected === 0 ? 'var(--success-bg)' : 'var(--danger-bg)',
                                fontWeight: 'bold',
                                color: totalAmount - calcData.expected === 0 ? 'var(--success)' : 'var(--danger)',
                            }}
                        >
                            {t('pos.diff', { amount: formatWon(totalAmount - calcData.expected) })}
                            {totalAmount - calcData.expected === 0 ? t('pos.diffOk') : t('pos.diffBad')}
                        </div>
                        <button onClick={handleClose} className="btn-base btn-finish">
                            {t('pos.confirmClose')}
                        </button>
                        <button onClick={onClose} className="btn-cancel">
                            {t('pos.cancelClose')}
                        </button>
                    </>
                )}

                {/* --- [상황 3: 완료] --- */}
                {step === 'done' && (
                    <>
                        <div style={{ fontSize: '3.5rem', margin: '10px 0' }}>🔒</div>
                        <p style={{ fontSize: '1.1rem', fontWeight: 'bold', color: 'var(--text-primary)' }}>
                            {t('pos.done')}
                        </p>
                        <button onClick={onClose} className="btn-base btn-open">
                            {tc('actions.confirm')}
                        </button>
                    </>
                )}
            </div>
        </div>
    );
}

export default CashSettlement;
