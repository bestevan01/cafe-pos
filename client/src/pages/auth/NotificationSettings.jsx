import { useTranslation } from 'react-i18next';
import StatsLayout from '../../components/stats/StatsLayout';
import StatCard from '../../components/stats/StatCard';
import ThemeToggle from '../../components/ThemeToggle';
import PushSetup from '../../components/PushSetup';
import AlertSchedule from '../../components/AlertSchedule';
import MyAlerts from '../../components/MyAlerts';

/**
 * 알림 설정 화면.
 *
 * 알림은 받는 사람이 다르다. 한데 섞어 놓으면 카드 안의 작은 글씨를 읽어야 누구에게 가는지
 * 알 수 있어서, 받는 사람 기준으로 구역을 나눈다.
 *  - 관리자: '내가 받는 알림'(설정 가능) / '근무자에게 보내는 알림'(설정 가능)
 *  - 근무자: '내가 받는 알림'(읽기 전용 — 켜고 끄는 것은 관리자가 매장 단위로 한다)
 *
 * 기기에서 받을지(권한·푸시)는 사람마다 기기마다 다르므로 누구나 맨 위에서 켠다.
 *
 * @param {{onBack: () => void, isAdmin: boolean}} props
 */
function NotificationSettings({ onBack, isAdmin }) {
    const { t } = useTranslation('notifications');
    return (
        <StatsLayout title={t('settings.title')} onBack={onBack} actions={<ThemeToggle />}>
            <style>{`
                .ns-section { grid-column: 1 / -1; margin: 12px 0 -8px; display: flex; align-items: baseline; gap: 10px; }
                .ns-section b { font-size: 1.02rem; font-weight: 800; color: var(--text-primary, #222); }
                .ns-section span { font-size: .8rem; color: var(--text-secondary, #999); }
            `}</style>

            <StatCard title={t('settings.thisDevice')} icon="📱" wide>
                <PushSetup />
            </StatCard>

            {isAdmin ? (
                <>
                    <div className="ns-section">
                        <b>{t('settings.adminSection')}</b>
                        <span>{t('settings.adminSectionHint')}</span>
                    </div>
                    <AlertSchedule
                        alertKey="inventory_low"
                        title={t('settings.inventoryLow.title')}
                        hint={t('settings.inventoryLow.hint')}
                    />

                    <div className="ns-section">
                        <b>{t('settings.staffSection')}</b>
                        <span>{t('settings.staffSectionHint')}</span>
                    </div>
                    <AlertSchedule
                        alertKey="hygiene_check_reminder"
                        title={t('settings.hygiene.title')}
                        hint={t('settings.hygiene.hint')}
                        timesFrom={t('settings.hygiene.timesFrom')}
                    />
                    <AlertSchedule
                        alertKey="inventory_count_reminder"
                        title={t('settings.inventoryCount.title')}
                        hint={t('settings.inventoryCount.hint')}
                        timesFrom={t('settings.inventoryCount.timesFrom')}
                    />
                </>
            ) : (
                <MyAlerts />
            )}
        </StatsLayout>
    );
}

export default NotificationSettings;
