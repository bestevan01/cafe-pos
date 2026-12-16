import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n';
import { displayOrderItemName } from '../../utils/orderItemName';
import { formatWon, formatDate } from '../../i18n/format';
import { socket, onResync } from '../../utils/socket';
import { debounce } from '../../utils/debounce';
import * as XLSX from 'xlsx';
import AdvancedStats from './AdvancedStats.jsx';
import AdminUserMenu from '../../components/AdminUserMenu';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import { useNotification } from '../../hooks/useNotification';
import { useAdminView } from '../../hooks/useAdminView';

/** 결제수단 값을 번역 키로. 알 수 없는 값은 현금으로 본다(화면의 기존 동작 그대로). @param {string} m */
const payKey = (m) => (m === 'bank' || m === 'event' ? m : 'cash');

/**
 * @param {object} props
 * @param {() => void} props.onBack
 */
function SalesDashboard({ onBack }) {
    const { t } = useTranslation('admin');
    const { t: tc } = useTranslation('common');
    const { notify, confirm } = useNotification();
    // ---------------------------------------------------------
    // [1] 상태 관리 (State)
    // ---------------------------------------------------------
    const now = new Date();
    const [salesData, setSalesData] = useState(/** @type {import('../../types').OrderRow[]} */ ([]));
    const [loading, setLoading] = useState(true);
    const [summary, setSummary] = useState(
        /** @type {import('../../types').SalesSummary} */ ({
            today: 0,
            month: 0,
            total: 0,
            totalCount: 0,
            periods: [],
        }),
    );
    // { 'year-month': rows } — 받은 달 캐싱
    const monthCacheRef = useRef(/** @type {Record<string, import('../../types').OrderRow[]>} */ ({}));

    // 필터링 상태 (연·월 = 서버 fetch 단위(기본 이번 달), 일·시·결제 = 클라 필터)
    const [selectedYear, setSelectedYear] = useState(String(now.getFullYear()));
    const [selectedMonth, setSelectedMonth] = useState(String(now.getMonth() + 1));
    const [selectedDay, setSelectedDay] = useState('all');
    const [selectedHour, setSelectedHour] = useState('all');
    const [selectedPaymentMethod, setSelectedPaymentMethod] = useState('all');

    // UI 상태 (정렬, 고급 통계 모드)
    const [sortConfig, setSortConfig] = useState(
        /** @type {{key: string|null, direction: 'asc'|'desc'|'default'}} */ ({ key: null, direction: 'default' }),
    );
    const [showAdvanced, setShowAdvanced] = useAdminView('sales.advanced', false);

    // API 권한 토큰
    const getAuthHeader = () => ({
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
    });

    // ---------------------------------------------------------
    // [2] 데이터 조회 및 API
    // ---------------------------------------------------------
    const fetchSummary = useCallback(async () => {
        try {
            const res = await axios.get('/api/admin/sales/summary', getAuthHeader());
            setSummary(res.data);
        } catch {
            notify(i18n.t('admin:sales.summaryFailed'), { icon: '⚠️', dedupeKey: 'load-sales' });
        }
    }, [notify]);

    // 연+월 단위로 받아 캐싱. 이미 받은 달은 재요청 없이 즉시 표시.
    const fetchMonth = useCallback(
        /**
         * @param {string|number} year
         * @param {string|number} month
         * @param {{force?: boolean}} [opts]
         */
        async (year, month, { force = false } = {}) => {
            const key = `${year}-${month}`;
            if (!force && monthCacheRef.current[key]) {
                setSalesData(monthCacheRef.current[key]);
                return;
            }
            try {
                setLoading(true);
                const res = await axios.get(`/api/admin/sales?year=${year}&month=${month}`, getAuthHeader());
                monthCacheRef.current[key] = res.data;
                setSalesData(res.data);
            } catch (/** @type {any} */ err) {
                if (err.response && err.response.status === 401)
                    notify(i18n.t('admin:sales.sessionExpired'), { icon: '🔒' });
                else notify(i18n.t('admin:sales.loadFailed'), { icon: '⚠️', dedupeKey: 'load-sales' });
            } finally {
                setLoading(false);
            }
        },
        [notify],
    );

    useEffect(() => {
        // fetchSummary는 useCallback으로 메모이즈된 비동기 함수라 setState가 await 이후에만 일어남(effect 본문에서 동기 호출 아님) — 규칙 오탐.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void fetchSummary();
    }, [fetchSummary]);

    // 캐셔가 주문을 받는 동안 숫자가 멈춰 있지 않도록 다시 불러온다.
    // 이 화면은 보기 전용이라(매출 삭제는 단발 동작) 도중에 갱신돼도 입력이 날아갈 게 없다.
    useEffect(() => {
        // fetchMonth는 이미 받아 온 달을 캐시해 두고 재요청하지 않는다. force를 주지 않으면
        // 캐시에 있던 옛 목록을 그대로 다시 꽂아, 합계만 바뀌고 매출 내역은 그대로 남는다.
        const refresh = debounce(() => {
            void fetchSummary();
            void fetchMonth(selectedYear, selectedMonth, { force: true });
        });
        // 매출은 결제된 주문만 센다. 주문 생성·주방 완료·전달 완료는 숫자를 바꾸지 않으므로
        // 그 신호까지 듣지 않는다(주문 하나에 네 번 오던 것이 결제 한 번으로 줄어든다).
        socket.on('sales_updated', refresh.run);
        // 연결이 끊긴 동안 온 신호는 다시 오지 않는다. 돌아오면 다시 받는다(utils/socket.js).
        const offResync = onResync(refresh.run);
        return () => {
            offResync();
            refresh.cancel();
            socket.off('sales_updated', refresh.run);
        };
    }, [fetchSummary, fetchMonth, selectedYear, selectedMonth]);

    useEffect(() => {
        void fetchMonth(selectedYear, selectedMonth);
    }, [selectedYear, selectedMonth, fetchMonth]);

    /** @param {string} id */
    const handleDelete = async (id) => {
        if (
            !(await confirm(t('sales.deleteConfirm'), {
                title: t('sales.deleteTitle'),
                confirmText: t('sales.delete'),
                danger: true,
            }))
        )
            return;
        try {
            await axios.delete(`/api/admin/sales/${id}`, getAuthHeader());
            await fetchMonth(selectedYear, selectedMonth, { force: true });
            await fetchSummary();
        } catch {
            notify(t('sales.deleteFailed'), { icon: '⚠️' });
        }
    };

    // ---------------------------------------------------------
    // [3] 필터링 및 정렬 로직 (useMemo)
    // ---------------------------------------------------------
    const filteredData = useMemo(() => {
        let target = salesData;
        if (selectedYear !== 'all')
            target = target.filter((item) => new Date(item.created_at).getFullYear() === parseInt(selectedYear));
        if (selectedMonth !== 'all')
            target = target.filter((item) => new Date(item.created_at).getMonth() + 1 === parseInt(selectedMonth));
        if (selectedDay !== 'all')
            target = target.filter((item) => new Date(item.created_at).getDate() === parseInt(selectedDay));
        if (selectedHour !== 'all')
            target = target.filter((item) => new Date(item.created_at).getHours() === parseInt(selectedHour));
        if (selectedPaymentMethod !== 'all')
            target = target.filter((item) => item.payment_method === selectedPaymentMethod);
        return target;
    }, [salesData, selectedYear, selectedMonth, selectedDay, selectedHour, selectedPaymentMethod]);

    const sortedData = useMemo(() => {
        let sortableItems = [...filteredData];
        if (sortConfig.key !== null && sortConfig.direction !== 'default') {
            sortableItems.sort((a, b) => {
                const sortKey = /** @type {keyof import('../../types').OrderRow} */ (sortConfig.key);
                // 컬럼마다 값의 타입(문자열/숫자/날짜)이 달라 any로 두고 아래에서 분기 처리한다.
                /** @type {any} */
                let aValue = a[sortKey] ?? '';
                /** @type {any} */
                let bValue = b[sortKey] ?? '';

                if (sortConfig.key === 'created_at') {
                    aValue = new Date(aValue);
                    bValue = new Date(bValue);
                } else if (typeof aValue === 'string') {
                    return sortConfig.direction === 'asc' ? aValue.localeCompare(bValue) : bValue.localeCompare(aValue);
                }

                if (aValue < bValue) return sortConfig.direction === 'asc' ? -1 : 1;
                if (aValue > bValue) return sortConfig.direction === 'asc' ? 1 : -1;
                return 0;
            });
        }
        return sortableItems;
    }, [filteredData, sortConfig]);

    // ---------------------------------------------------------
    // [4] 통계 계산 로직
    // ---------------------------------------------------------
    const stats = useMemo(() => {
        // 오늘/이번달/전체는 서버 집계(summary), 현재 조회 기간 합계/건수는 클라(filteredData)
        const filteredTotal = filteredData.reduce((acc, cur) => acc + cur.total_price, 0);
        return {
            today: summary.today,
            month: summary.month,
            total: summary.total,
            count: filteredData.length,
            filteredTotal,
        };
    }, [summary, filteredData]);

    // ---------------------------------------------------------
    // [5] 헬퍼 함수 (정렬, 엑셀, 옵션 생성)
    // ---------------------------------------------------------
    /** @param {string} key */
    const requestSort = (key) => {
        let direction = /** @type {'asc'|'desc'|'default'} */ ('asc');
        if (sortConfig.key === key) {
            if (sortConfig.direction === 'asc') direction = 'desc';
            else if (sortConfig.direction === 'desc') direction = 'default';
        }
        setSortConfig({ key, direction });
    };

    /** @param {string} name */
    const getSortIndicator = (name) => {
        if (sortConfig.key !== name || sortConfig.direction === 'default') return ' -';
        return sortConfig.direction === 'asc' ? ' ▲' : ' ▼';
    };

    const exportExcel = () => {
        const excelData = sortedData.map((item) => ({
            [t('sales.excel.date')]: formatDate(item.created_at, { dateStyle: 'short', timeStyle: 'medium' }),
            [t('sales.excel.orderNo')]: item.display_id,
            [t('sales.excel.dailyNo')]: item.daily_number,
            [t('sales.excel.menu')]: displayOrderItemName(item.menu_name),
            [t('sales.excel.qty')]: item.quantity,
            [t('sales.excel.amount')]: item.total_price,
            [t('sales.excel.method')]: t(`sales.excelMethod.${payKey(item.payment_method)}`),
            [t('sales.excel.staff')]: item.staff_name,
        }));
        const ws = XLSX.utils.json_to_sheet(excelData);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, t('sales.excel.sheet'));
        XLSX.writeFile(wb, `${t('sales.excel.file')}_${selectedYear}-${String(selectedMonth).padStart(2, '0')}.xlsx`);
    };

    const resetFilters = () => {
        const d = new Date();
        setSelectedYear(String(d.getFullYear()));
        setSelectedMonth(String(d.getMonth() + 1));
        setSelectedDay('all');
        setSelectedHour('all');
        setSelectedPaymentMethod('all');
        setSortConfig({ key: null, direction: 'default' });
    };

    // 연·월 옵션은 서버 요약(periods)에서, 일·시 옵션은 받은 달(salesData)에서
    const getAvailableYears = () => Array.from(new Set(summary.periods.map((p) => p.year))).sort((a, b) => b - a);
    const getAvailableMonths = () =>
        summary.periods
            .filter((p) => p.year === parseInt(selectedYear))
            .map((p) => p.month)
            .sort((a, b) => a - b);
    const getAvailableDays = () =>
        Array.from(new Set(salesData.map((item) => new Date(item.created_at).getDate()))).sort((a, b) => a - b);
    const getAvailableHours = () =>
        selectedDay === 'all'
            ? []
            : Array.from(
                  new Set(
                      salesData
                          .filter((item) => new Date(item.created_at).getDate() === parseInt(selectedDay))
                          .map((item) => new Date(item.created_at).getHours()),
                  ),
              ).sort((a, b) => a - b);

    const periodLabel = useMemo(() => {
        const monthName = tc(`months.${Number(selectedMonth)}`);
        const p = { year: selectedYear, monthName, day: selectedDay, hour: selectedHour };
        // 연월 / 연월일 / 연월일시를 통째로 한 문장 틀로 만든다(언어마다 어순이 달라 이어 붙일 수 없다).
        let label = t('sales.periodYM', p);
        if (selectedDay !== 'all') label = t(selectedHour !== 'all' ? 'sales.periodYMDH' : 'sales.periodYMD', p);
        if (selectedPaymentMethod !== 'all') label += ` (${t(`sales.periodMethod.${payKey(selectedPaymentMethod)}`)})`;
        return label;
    }, [t, tc, selectedYear, selectedMonth, selectedDay, selectedHour, selectedPaymentMethod]);

    // ---------------------------------------------------------
    // [6] 렌더링 (Render)
    // ---------------------------------------------------------
    if (showAdvanced) return <AdvancedStats onBack={() => setShowAdvanced(false)} />;

    return (
        <div className="sales-container">
            <style>
                {`
                .sales-container { padding: 20px; background-color: var(--bg-color, #f4f6f8); height: 100dvh; display: flex; flex-direction: column; box-sizing: border-box; transition: background-color 0.3s ease; overflow: hidden; }
                .sales-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px; flex-shrink: 0; gap: 10px; }
                /* PC에서는 .sales-container가 height:100dvh + overflow:hidden이라 페이지가 스크롤되지
                   않는다(표만 내부 스크롤). 헤더는 늘 보이므로 sticky가 필요 없고, 오히려 sticky를 걸면
                   기준이 뷰포트가 아닌 이 컨테이너가 되어 음수 마진과 충돌해 아래 요소를 덮는다.
                   컨테이너가 실제로 스크롤되는 모바일에서만 고정한다(아래 미디어쿼리). */
                .sales-header {
                    margin: -20px -20px 20px -20px; padding: 12px 20px;
                    border-bottom: 1px solid var(--border-color, rgba(0,0,0,.08));
                }
                .sales-page-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 16px; flex-shrink: 0; }
                .header-left, .header-right { display: flex; align-items: center; gap: 10px; }
                
                .sl-hdr-btn { white-space: nowrap; }
                
                .stats-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; margin-bottom: 25px; flex-shrink: 0; }
                .stat-card { background-color: var(--card-bg, white); padding: 25px 20px; border-radius: var(--radius-lg); box-shadow: 0 4px 15px rgba(0,0,0,0.05); text-align: center; transition: background-color 0.3s; }
                .stat-title { margin: 0 0 10px 0; font-size: 1rem; color: var(--text-secondary, #666); font-weight: bold; }
                .stat-val { margin: 0; font-size: 1.8rem; font-weight: 800; color: var(--text-primary, #333); }
                .stat-val.green { color: var(--success); } .stat-val.blue { color: #1565c0; }

                .table-card { flex: 1; display: flex; flex-direction: column; min-height: 0; } /* 카드 외형은 공용 <Card>가 담당 */
                .filter-area { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 15px; margin-bottom: 20px; flex-shrink: 0; }
                .filter-group { display: flex; gap: 10px; flex-wrap: wrap; justify-content: flex-end; }
                .filter-row { display: flex; gap: 8px; flex-wrap: wrap; }
                .filter-select { height: 36px; padding: 0 12px; border-radius: var(--radius-sm); border: 1px solid var(--border-color, #ccc); background-color: var(--card-bg, white); color: var(--text-primary, #333); }
                .btn-filter { height: 36px; padding: 0 15px; border-radius: var(--radius-sm); border: none; color: white; cursor: pointer; font-weight: bold; }

                .table-responsive { flex: 1; overflow: auto; }
                .sales-table { width: 100%; border-collapse: collapse; text-align: center; }
                .sales-table th { padding: 15px; border-bottom: 2px solid var(--border-color, #ddd); position: sticky; top: 0; background-color: var(--card-bg, white); z-index: 10; cursor: pointer; color: var(--text-secondary, #666); }
                .sales-table td { padding: 12px; border-bottom: 1px solid var(--border-color, #eee); color: var(--text-primary, #333); }
                
                .pay-badge { padding: 4px 8px; border-radius: var(--radius-sm); font-size: 0.85rem; font-weight: bold; }
                .pay-cash { background-color: rgba(46, 125, 50, 0.1); color: var(--success); }
                .pay-bank { background-color: rgba(237, 108, 2, 0.1); color: #ed6c02; }
                .pay-event { background-color: rgba(0, 123, 255, 0.1); color: var(--accent); }
                .btn-del { padding: 6px 12px; background-color: var(--danger-bg); color: var(--danger); border: none; border-radius: var(--radius-sm); cursor: pointer; font-weight: bold; }
                
                .sales-card-view { display: none; }
                
                /* 다크모드 오버라이드 */
                [data-theme='dark'] .stat-val.green { color: #4caf50; }
                [data-theme='dark'] .stat-val.blue { color: #4facfe; }
                [data-theme='dark'] .pay-cash { background-color: rgba(76, 175, 80, 0.15); color: #81c784; }
                [data-theme='dark'] .pay-bank { background-color: rgba(255, 152, 0, 0.15); color: #ffb74d; }
                [data-theme='dark'] .pay-event { background-color: rgba(0, 123, 255, 0.15); color: #66b2ff; }
                [data-theme='dark'] .btn-del { background-color: rgba(220, 53, 69, 0.2); color: #ff8a80; }

                /* 모바일 반응형 */
                @media (max-width: 768px) {
                    .sales-page-actions { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 14px; }
                    .sales-container { height: auto; min-height: 100dvh; padding: 15px; overflow: visible; }
                    /* 모바일에서는 컨테이너가 overflow:visible + height:auto로 바뀌어 페이지가 스크롤된다.
                       이때만 헤더를 고정한다. 세로로 쌓으면 고정 바가 화면을 계속 차지하므로 한 줄 유지. */
                    .sales-header {
                        position: sticky; top: 0; z-index: 30;
                        flex-direction: row; align-items: center; gap: 8px;
                        margin: -15px -15px 16px -15px; padding: 10px 15px;
                        background: var(--bg-color, #f4f6f8);
                    }
                    .header-left { width: auto; min-width: 0; }
                    /* 액션 버튼을 3등분 그리드로 → 컨테이너 폭에 갇혀 오른쪽으로 넘치지 않음 */
                    /* 버튼 3개는 .sales-page-actions로 옮겼다. 여기엔 테마 토글만 남아
                       3열 그리드를 유지하면 빈 칸이 생겨 토글이 왼쪽으로 붙는다. */
                    .header-right { width: auto; margin-top: 0; display: flex; }
                    /* 헤더가 한 줄 flex로 유지되므로 absolute로 띄울 필요가 없다.
                       띄워두면 sticky 헤더의 padding 위로 올라가 잘린다. */
                    .theme-wrapper { position: static; flex-shrink: 0; }
                    /* 좁으면 버튼 글자가 두 줄로 줄바꿈(grid가 높이를 맞춤). nowrap·패딩 축소 */
                    .sl-hdr-btn { white-space: normal; min-width: 0; padding-left: 6px; padding-right: 6px; font-size: 0.82rem; line-height: 1.25; }
                    .stats-grid { grid-template-columns: 1fr; }
                    .table-card { padding: 0; background: none; border: none; box-shadow: none; display: block; }
                    .table-responsive { display: none; }
                    .sales-card-view { display: flex; flex-direction: column; gap: 12px; }
                    .filter-area { flex-direction: column; align-items: stretch; }
                    .filter-row { display: grid; width: 100%; }
                    .filter-row.top-row { grid-template-columns: 1fr 2fr; }
                    .filter-row.bottom-row { grid-template-columns: repeat(4, 1fr); }
                    .filter-select { padding: 0 4px; text-align: center; font-size: 0.85rem; }
                    
                    .mobile-card { background-color: var(--card-bg, white); border-radius: var(--radius-lg); padding: 15px; box-shadow: 0 2px 8px rgba(0,0,0,0.05); display: flex; flex-direction: column; gap: 10px; border: 1px solid var(--border-color, #eee); }
                    .mc-header, .mc-body, .mc-footer { display: flex; justify-content: space-between; align-items: center; }
                    .mc-header { border-bottom: 1px dashed var(--border-color, #ddd); padding-bottom: 8px; font-size: 0.85rem; color: var(--text-secondary, #666); }
                    .mc-menu { font-weight: bold; font-size: 1.1rem; color: var(--text-primary, #333); }
                    .mc-price { font-weight: bold; color: #d32f2f; font-size: 1.1rem; }
                }
                `}
            </style>

            {/* 헤더 영역 */}
            <div className="sales-header">
                <div className="header-left">
                    <Button variant="neutral" icon="⬅" onClick={onBack}>
                        {t('sales.back')}
                    </Button>
                    <h2 className="admin-page-title">{t('sales.title')}</h2>
                </div>
                <div className="header-right">
                    <div className="theme-wrapper">
                        <AdminUserMenu />
                    </div>
                </div>
            </div>

            {/* 페이지 전용 버튼은 고정 바에 넣지 않는다. 좁은 화면에서 두 줄로 접히면
                고정 바가 계속 화면을 잡아먹어 표가 밀린다. */}
            <div className="sales-page-actions">
                <Button
                    variant="secondary"
                    icon="🔄"
                    className="sl-hdr-btn"
                    onClick={() => {
                        void fetchMonth(selectedYear, selectedMonth, { force: true });
                        void fetchSummary();
                    }}
                >
                    {t('sales.refresh')}
                </Button>
                <Button variant="secondary" icon="📊" className="sl-hdr-btn" onClick={() => setShowAdvanced(true)}>
                    {t('sales.advanced')}
                </Button>
                <Button variant="secondary" icon="📗" className="sl-hdr-btn" onClick={exportExcel}>
                    {t('sales.excelButton')}
                </Button>
            </div>

            {/* 요약 통계 카드 (서버 집계 — 데이터가 쌓여도 즉시) */}
            <div className="stats-grid">
                <div className="stat-card">
                    <h3 className="stat-title">{t('sales.today')}</h3>
                    <p className="stat-val">{formatWon(stats.today)}</p>
                </div>
                <div className="stat-card">
                    <h3 className="stat-title">{t('sales.thisMonth')}</h3>
                    <p className="stat-val green">{formatWon(stats.month)}</p>
                </div>
                <div className="stat-card">
                    <h3 className="stat-title">{t('sales.total')}</h3>
                    <p className="stat-val blue">{formatWon(stats.total)}</p>
                </div>
            </div>

            {/* 상세 내역 테이블 및 필터 */}
            <Card className="table-card">
                <div className="filter-area">
                    <h3 className="filter-title" style={{ margin: 0 }}>
                        {t('sales.detail', { period: periodLabel })}{' '}
                        <span style={{ fontWeight: 'normal', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                            {t('sales.detailCount', {
                                count: tc('units.count', { n: stats.count }),
                                amount: formatWon(stats.filteredTotal),
                            })}
                        </span>
                    </h3>
                    <div className="filter-group">
                        <div className="filter-row top-row">
                            <button
                                onClick={resetFilters}
                                className="btn-filter"
                                style={{ backgroundColor: 'var(--neutral)' }}
                            >
                                {t('sales.toThisMonth')}
                            </button>
                            <select
                                value={selectedPaymentMethod}
                                onChange={(e) => setSelectedPaymentMethod(e.target.value)}
                                className="filter-select"
                                style={{
                                    borderColor:
                                        selectedPaymentMethod !== 'all' ? 'var(--accent)' : 'var(--border-color, #ccc)',
                                }}
                            >
                                <option value="all">{t('sales.methodAll')}</option>
                                <option value="cash">{t('sales.methodCash')}</option>
                                <option value="bank">{t('sales.methodBank')}</option>
                            </select>
                        </div>
                        <div className="filter-row bottom-row">
                            <select
                                value={selectedYear}
                                onChange={(e) => {
                                    const y = e.target.value;
                                    setSelectedYear(y);
                                    const ms = summary.periods
                                        .filter((p) => p.year === parseInt(y))
                                        .map((p) => p.month)
                                        .sort((a, b) => b - a);
                                    if (ms.length > 0 && !ms.includes(parseInt(selectedMonth)))
                                        setSelectedMonth(String(ms[0]));
                                    setSelectedDay('all');
                                    setSelectedHour('all');
                                }}
                                className="filter-select"
                            >
                                {getAvailableYears().map((year) => (
                                    <option key={year} value={String(year)}>
                                        {tc('units.year', { n: year })}
                                    </option>
                                ))}
                            </select>
                            <select
                                value={selectedMonth}
                                onChange={(e) => {
                                    setSelectedMonth(e.target.value);
                                    setSelectedDay('all');
                                    setSelectedHour('all');
                                }}
                                className="filter-select"
                            >
                                {getAvailableMonths().map((month) => (
                                    <option key={String(month)} value={String(month)}>
                                        {tc(`months.${Number(month)}`)}
                                    </option>
                                ))}
                            </select>
                            <select
                                value={selectedDay}
                                onChange={(e) => {
                                    setSelectedDay(e.target.value);
                                    setSelectedHour('all');
                                }}
                                className="filter-select"
                            >
                                <option value="all">{t('sales.dayAll')}</option>
                                {getAvailableDays().map((day) => (
                                    <option key={String(day)} value={String(day)}>
                                        {tc('units.day', { n: day })}
                                    </option>
                                ))}
                            </select>
                            <select
                                value={selectedHour}
                                onChange={(e) => setSelectedHour(e.target.value)}
                                className="filter-select"
                                disabled={selectedDay === 'all'}
                            >
                                <option value="all">{t('sales.hourAll')}</option>
                                {getAvailableHours().map((hour) => (
                                    <option key={String(hour)} value={String(hour)}>
                                        {tc('units.hour', { hour })}
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>
                </div>

                {/* PC 테이블 뷰 */}
                <div className="table-responsive">
                    <table className="sales-table">
                        <thead>
                            <tr>
                                <th onClick={() => requestSort('created_at')}>
                                    {t('sales.colDateTime')} {getSortIndicator('created_at')}
                                </th>
                                <th onClick={() => requestSort('display_id')}>
                                    {t('sales.colOrderNo')} {getSortIndicator('display_id')}
                                </th>
                                <th onClick={() => requestSort('menu_name')}>
                                    {t('sales.colMenu')} {getSortIndicator('menu_name')}
                                </th>
                                <th onClick={() => requestSort('quantity')}>
                                    {t('sales.colQty')} {getSortIndicator('quantity')}
                                </th>
                                <th onClick={() => requestSort('total_price')}>
                                    {t('sales.colAmount')} {getSortIndicator('total_price')}
                                </th>
                                <th onClick={() => requestSort('payment_method')}>
                                    {t('sales.colMethod')} {getSortIndicator('payment_method')}
                                </th>
                                <th onClick={() => requestSort('staff_name')}>
                                    {t('sales.colStaff')} {getSortIndicator('staff_name')}
                                </th>
                                <th>{t('sales.colManage')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                <tr>
                                    <td
                                        colSpan={8}
                                        style={{ padding: '30px', textAlign: 'center', color: 'var(--text-secondary)' }}
                                    >
                                        {t('sales.loading')}
                                    </td>
                                </tr>
                            ) : sortedData.length === 0 ? (
                                <tr>
                                    <td
                                        colSpan={8}
                                        style={{ padding: '30px', textAlign: 'center', color: 'var(--text-secondary)' }}
                                    >
                                        {t('sales.empty')}
                                    </td>
                                </tr>
                            ) : (
                                sortedData.map((item) => (
                                    <tr key={item.id}>
                                        <td>
                                            {formatDate(item.created_at, {
                                                year: 'numeric',
                                                month: '2-digit',
                                                day: '2-digit',
                                                hour: '2-digit',
                                                minute: '2-digit',
                                                hour12: false,
                                            })}
                                        </td>
                                        <td
                                            style={{
                                                fontSize: '0.85rem',
                                                color: 'var(--text-secondary)',
                                            }}
                                        >
                                            {item.display_id}
                                        </td>
                                        <td style={{ fontWeight: 'bold' }}>{displayOrderItemName(item.menu_name)}</td>
                                        <td>{item.quantity}</td>
                                        <td className="text-red" style={{ fontWeight: 'bold' }}>
                                            {formatWon(item.total_price)}
                                        </td>
                                        <td>
                                            <span
                                                className={`pay-badge ${item.payment_method === 'bank' ? 'pay-bank' : item.payment_method === 'event' ? 'pay-event' : 'pay-cash'}`}
                                            >
                                                {t(`sales.pay.${payKey(item.payment_method)}`)}
                                            </span>
                                        </td>
                                        <td className="text-blue" style={{ fontWeight: 'bold' }}>
                                            {item.staff_name || '-'}
                                        </td>
                                        <td>
                                            {/* eslint-disable-next-line react-hooks/refs -- handleDelete는 onClick(이벤트 핸들러) 안에서만 실행되고, 내부에서 호출하는 fetchMonth의 monthCacheRef 읽기도 렌더링 중이 아니라 오탐 */}
                                            <button onClick={() => handleDelete(item.id)} className="btn-del">
                                                {t('sales.delete')}
                                            </button>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>

                {/* 모바일 카드 뷰 */}
                <div className="sales-card-view">
                    {loading ? (
                        <div style={{ textAlign: 'center', padding: '30px', color: 'var(--text-secondary)' }}>
                            {t('sales.loading')}
                        </div>
                    ) : sortedData.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '30px', color: 'var(--text-secondary)' }}>
                            {t('sales.empty')}
                        </div>
                    ) : (
                        sortedData.map((item) => (
                            <div key={item.id} className="mobile-card">
                                <div className="mc-header">
                                    <span>
                                        {formatDate(item.created_at, {
                                            year: '2-digit',
                                            month: '2-digit',
                                            day: '2-digit',
                                            hour: '2-digit',
                                            minute: '2-digit',
                                            hour12: false,
                                        })}
                                    </span>
                                    <span style={{ fontFamily: 'monospace' }}>{item.display_id}</span>
                                </div>
                                <div className="mc-body">
                                    <div className="mc-menu">
                                        {displayOrderItemName(item.menu_name)}{' '}
                                        <span
                                            style={{
                                                fontSize: '0.9rem',
                                                fontWeight: 'normal',
                                                backgroundColor: 'var(--bg-color)',
                                                padding: '2px 6px',
                                                borderRadius: '5px',
                                            }}
                                        >
                                            x{item.quantity}
                                        </span>
                                    </div>
                                    <div className="mc-price">{formatWon(item.total_price)}</div>
                                </div>
                                <div className="mc-footer">
                                    <span
                                        style={{
                                            fontSize: '0.85rem',
                                            color: '#1565c0',
                                            fontWeight: 'bold',
                                            backgroundColor: 'rgba(21,101,192,0.1)',
                                            padding: '4px 8px',
                                            borderRadius: '4px',
                                        }}
                                    >
                                        👤 {item.staff_name || '-'}
                                    </span>
                                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                        <span
                                            className={`pay-badge ${item.payment_method === 'bank' ? 'pay-bank' : item.payment_method === 'event' ? 'pay-event' : 'pay-cash'}`}
                                        >
                                            {t(`sales.pay.${payKey(item.payment_method)}`)}
                                        </span>
                                        {/* eslint-disable-next-line react-hooks/refs -- handleDelete는 onClick(이벤트 핸들러) 안에서만 실행되고, 내부에서 호출하는 fetchMonth의 monthCacheRef 읽기도 렌더링 중이 아니라 오탐 */}
                                        <button onClick={() => handleDelete(item.id)} className="btn-del">
                                            {t('sales.delete')}
                                        </button>
                                    </div>
                                </div>
                            </div>
                        ))
                    )}
                </div>
            </Card>
        </div>
    );
}

export default SalesDashboard;
