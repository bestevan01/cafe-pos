import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import { formatNumber, formatWon, formatCompact } from '../../i18n/format';
import { socket, onResync } from '../../utils/socket';
import { debounce } from '../../utils/debounce';
import AdminUserMenu from '../../components/AdminUserMenu';
import { useNotification } from '../../hooks/useNotification';
import i18n from '../../i18n';
import { displayOrderItemName } from '../../utils/orderItemName';
import StatsLayout from '../../components/stats/StatsLayout';
import StatCard from '../../components/stats/StatCard';
import BarList from '../../components/stats/BarList';
import BarChart from '../../components/stats/BarChart';
import SummaryTiles from '../../components/stats/SummaryTiles';

// DAYOFWEEK는 1=일 ~ 7=토. 읽는 순서를 월~일로 바꾸고, 주문이 없던 요일도 0으로 채워
// 한 주가 통째로 보이게 한다. 빈 요일이 빠지면 '금요일이 얼마나 되나'를 눈으로 비교할 수 없다.
const WEEK = [
    { dow: 2, iso: 1 },
    { dow: 3, iso: 2 },
    { dow: 4, iso: 3 },
    { dow: 5, iso: 4 },
    { dow: 6, iso: 5 },
    { dow: 7, iso: 6 },
    { dow: 1, iso: 7 },
];

/**
 * @param {object} props
 * @param {() => void} props.onBack
 */
function AdvancedStats({ onBack }) {
    const { t } = useTranslation('admin');
    const { t: tc } = useTranslation('common');
    const { notify } = useNotification();
    const [stats, setStats] = useState(
        /** @type {{itemStats: any[], timeStats: any[], dowStats: any[], summary: any}} */ ({
            itemStats: [],
            timeStats: [],
            dowStats: [],
            summary: { totalSales: 0, orderCount: 0, avgOrderValue: 0 },
        }),
    );
    const [loading, setLoading] = useState(true);

    const getAuthHeader = () => ({
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
    });

    // 소켓에서도 다시 부를 수 있게 함수로 뺀다.
    const fetchStats = useCallback(() => {
        axios
            .get('/api/admin/stats', getAuthHeader())
            .then((res) => {
                setStats(res.data);
                setLoading(false);
            })
            .catch((err) => {
                console.error(err);
                notify(i18n.t('admin:advanced.loadFailed'), { icon: '⚠️' });
                setLoading(false);
            });
    }, [notify]);

    useEffect(() => {
        fetchStats();
    }, [fetchStats]);

    // 캐셔가 주문을 받는 동안 숫자가 멈춰 있지 않도록 다시 불러온다. 보기 전용 화면이다.
    useEffect(() => {
        const refresh = debounce(fetchStats);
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
    }, [fetchStats]);

    const weekSales = WEEK.map((d) => {
        const hit = stats.dowStats.find((/** @type {any} */ r) => Number(r.dow) === d.dow);
        return {
            name: tc(`weekdays.${d.iso}`),
            longName: tc(`weekdaysLong.${d.iso}`),
            total_sales: hit ? Number(hit.total_sales) : 0,
            order_count: hit ? Number(hit.order_count) : 0,
        };
    });
    const busiest = weekSales.reduce((a, b) => (b.total_sales > a.total_sales ? b : a), weekSales[0]);

    // 큰 금액은 '만' 단위로 줄여 타일 폭을 넘지 않게 한다.
    /** @param {number} n */
    const won = (n) => (n >= 10000 ? tc('format.wonCompact', { value: formatCompact(n) }) : formatWon(n));
    const sum = stats.summary || { totalSales: 0, orderCount: 0, avgOrderValue: 0 };
    const summaryItems = [
        { label: t('advanced.totalSales'), value: won(sum.totalSales) },
        { label: t('advanced.orderCount'), value: tc('units.count', { n: formatNumber(sum.orderCount) }) },
        { label: t('advanced.avgOrder'), value: formatWon(sum.avgOrderValue), hint: t('advanced.avgOrderHint') },
        {
            label: t('advanced.busiestDay'),
            value: busiest && busiest.total_sales > 0 ? busiest.longName : '-',
            hint: busiest && busiest.total_sales > 0 ? won(busiest.total_sales) : undefined,
        },
    ];

    // 새 통계 추가 = 아래에 <StatCard><차트/></StatCard> 한 덩어리만 더 넣으면 된다.
    return (
        <StatsLayout
            title={t('advanced.title')}
            onBack={onBack}
            actions={<AdminUserMenu />}
            summary={<SummaryTiles items={summaryItems} loading={loading} />}
        >
            {/* 성격이 같은 '구간별 매출' 두 개를 나란히 두어 서로 비교되게 한다 */}
            <StatCard title={t('advanced.byHour')} icon="⏰" loading={loading} empty={stats.timeStats.length === 0}>
                <BarChart
                    data={stats.timeStats}
                    label={(h) => tc('units.hour', { hour: h.hour })}
                    value={(h) => h.total_sales}
                    color="#4caf50"
                />
            </StatCard>

            <StatCard
                title={t('advanced.byWeekday')}
                icon="📅"
                loading={loading}
                empty={stats.dowStats.length === 0}
                subtitle={
                    stats.dowStats.length > 0 && busiest.total_sales > 0
                        ? t('advanced.busiestSubtitle', {
                              day: busiest.name,
                              count: tc('units.count', { n: formatNumber(busiest.order_count) }),
                          })
                        : null
                }
            >
                <BarChart data={weekSales} label={(d) => d.name} value={(d) => d.total_sales} color="#7e57c2" />
            </StatCard>

            {/* 메뉴는 개수만큼 목록이 길어지므로 한 줄 전체를 쓴다 */}
            <StatCard
                title={t('advanced.topMenus')}
                icon="🍔"
                wide
                loading={loading}
                empty={stats.itemStats.length === 0}
                subtitle={
                    stats.itemStats.length > 0
                        ? tc('units.menus', { count: stats.itemStats.length, num: stats.itemStats.length })
                        : null
                }
            >
                <BarList
                    data={stats.itemStats}
                    label={(i) => displayOrderItemName(i.menu_name)}
                    value={(i) => i.total_sales}
                    sublabel={(i) =>
                        `${tc('units.cups', { count: i.total_qty, num: formatNumber(i.total_qty) })} · ${formatWon(i.total_sales)}`
                    }
                    highlightTop={3}
                />
            </StatCard>
        </StatsLayout>
    );
}

export default AdvancedStats;
