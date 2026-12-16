import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import { apiErrorMessage } from '../i18n/apiError';
import StatCard from './stats/StatCard';
import { useNotification } from '../hooks/useNotification';
import { localizeSlotLabel } from '../utils/slotLabel';
import TranslationInputs from './TranslationInputs';

/** ISO 요일(1=월 … 7=일). 서버(utils/slotSchedule.js)가 같은 숫자를 이어 붙여 저장한다. */
const DAYS = [{ key: '1' }, { key: '2' }, { key: '3' }, { key: '4' }, { key: '5' }, { key: '6' }, { key: '7' }];
const ALL_DAYS = '1234567';

/**
 * '1234' → '월~목', '1235' → '월~수 · 금', '1234567' → '매일'. 서버가 주던 days_text를
 * 화면 언어로 직접 만든다(요일 이름은 common:weekdays).
 */
const daysLabel = (/** @type {string} */ days) => {
    if (!days || days === ALL_DAYS) return i18n.t('schedule:slot.everyDay');
    const name = (/** @type {number} */ n) => i18n.t(`common:weekdays.${n}`);
    const nums = [...days].map(Number);
    /** @type {string[]} */
    const parts = [];
    for (let i = 0; i < nums.length;) {
        let j = i;
        while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
        const a = name(nums[i]);
        const b = name(nums[j]);
        parts.push(j - i >= 2 ? `${a}~${b}` : j === i ? a : `${a} · ${b}`);
        i = j + 1;
    }
    return parts.join(' · ');
};

/** 요일 하나를 켜고 끈 새 문자열. 정렬해 둔다('4' + '1' → '14'). */
const toggleDay = (/** @type {string} */ days, /** @type {string} */ d) =>
    (days.includes(d) ? days.replace(d, '') : days + d).split('').sort().join('');

/**
 * 요일 고르기. 요일마다 운영 시간이 달라(예: 월~수 17시 마감, 목 16시 마감, 금 미운영)
 * 회차마다 적용 요일을 둔다.
 * @param {{days: string, onToggle: (d: string) => void, disabled?: boolean}} props
 */
function DayPicker({ days, onToggle, disabled }) {
    const { t } = useTranslation('schedule');
    const { t: tc } = useTranslation('common');
    return (
        <span className="is-days" role="group" aria-label={t('slot.daysAria')}>
            {DAYS.map((d) => (
                <button
                    key={d.key}
                    type="button"
                    className={`is-day ${days.includes(d.key) ? 'on' : ''}`}
                    aria-pressed={days.includes(d.key)}
                    disabled={disabled}
                    onClick={() => onToggle(d.key)}
                >
                    {tc(`weekdays.${d.key}`)}
                </button>
            ))}
        </span>
    );
}

/**
 * 회차 설정 — 재고 조사와 위생 점검이 함께 쓴다(서버: utils/slotSchedule.js).
 *
 * 매장마다 근무 시간이 달라 시각을 코드에 박을 수 없다. 코드는 매장끼리 공유하므로
 * 기본 시각도 두지 않는다 — 관리자가 매장에 맞게 넣는다.
 *
 * 관리자는 '하는 시각'만 정한다. 어느 시각까지 어느 회차로 볼지(경계)는 서버가
 * 이웃한 두 시각의 가운데로 계산한다 — 경계까지 입력하게 하면 "11시 조사인데 왜 13시까지
 * 11시 회차인가"를 매번 설명해야 한다.
 *
 * @param {object} props
 * @param {string} props.endpoint   예: '/api/admin/inventory/slots'
 * @param {string} props.title      카드 제목. 예: '조사 회차'
 * @param {string} props.work       하는 일. 예: '조사', '점검' — 안내 문구에 들어간다
 * @param {import('react').ReactNode} props.emptyHint  회차가 없을 때 어떻게 동작하는지
 */
function SlotSchedule({ endpoint, title, work, emptyHint }) {
    const { t } = useTranslation('schedule');
    const { notify, confirm } = useNotification();
    const [slots, setSlots] = useState(/** @type {any[]} */ ([]));
    // 특정 매장 시각을 미리 채워 두지 않는다(그대로 누르면 그 매장 시각이 들어간다).
    const [time, setTime] = useState('');
    // 비워 두면 서버가 시각으로 이름을 만든다('오후 4시'). 매장에서 부르는 이름(오픈·마감 등)이 있으면 적는다.
    const [name, setName] = useState('');
    // 새 회차의 적용 요일. 기본은 매일 — 요일이 따로 없는 매장은 건드릴 필요가 없다.
    const [newDays, setNewDays] = useState(ALL_DAYS);
    const [busyId, setBusyId] = useState(/** @type {number|null} */ (null));
    const [loading, setLoading] = useState(true);

    const authCfg = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });

    const load = useCallback(async () => {
        try {
            const res = await axios.get(endpoint, authCfg());
            setSlots(res.data);
        } catch {
            notify(i18n.t('schedule:slot.loadFailed'), { icon: '⚠️', dedupeKey: `load-slots:${endpoint}` });
        } finally {
            setLoading(false);
        }
    }, [endpoint, notify]);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void load();
    }, [load]);

    const add = async () => {
        if (!time) {
            notify(t('slot.pickTime'), { icon: '⚠️' });
            return;
        }
        if (!newDays) {
            notify(t('slot.pickDay'), { icon: '⚠️' });
            return;
        }
        try {
            await axios.post(endpoint, { run_at: time, label: name, days: newDays }, authCfg());
            setTime('');
            setName('');
            setNewDays(ALL_DAYS);
            await load();
        } catch (/** @type {any} */ err) {
            notify(apiErrorMessage(err, t('slot.addFailed')), { icon: '⚠️' });
        }
    };

    /** 이미 있는 회차의 요일을 바꾼다. 마지막 요일은 끄지 못한다(그러면 빼기와 같다). @param {any} s @param {string} d */
    const changeDays = async (s, d) => {
        const next = toggleDay(s.days, d);
        if (!next) {
            notify(t('slot.keepDay'), { icon: '⚠️' });
            return;
        }
        setBusyId(s.id);
        try {
            await axios.patch(`${endpoint}/${s.id}`, { days: next }, authCfg());
            await load();
        } catch (/** @type {any} */ err) {
            notify(apiErrorMessage(err, t('slot.daysFailed')), { icon: '⚠️' });
        } finally {
            setBusyId(null);
        }
    };

    /** 회차 이름의 번역 저장. @param {any} s @param {{en?: string, vi?: string}} patch */
    const saveTranslation = async (s, patch) => {
        try {
            await axios.patch(`${endpoint}/${s.id}`, { label_en: patch.en, label_vi: patch.vi }, authCfg());
            await load();
        } catch (/** @type {any} */ err) {
            notify(apiErrorMessage(err, i18n.t('common:translations.saveFailed')), { icon: '⚠️' });
        }
    };

    /** @param {any} s */
    const remove = async (s) => {
        if (
            !(await confirm(t('slot.removeConfirm', { label: localizeSlotLabel(s.label, s.slot_key) }), {
                confirmText: t('slot.removeButton'),
            }))
        )
            return;
        try {
            await axios.delete(`${endpoint}/${s.id}`, authCfg());
            await load();
        } catch (/** @type {any} */ err) {
            notify(apiErrorMessage(err, t('slot.removeFailed')), { icon: '⚠️' });
        }
    };

    return (
        <StatCard
            title={title}
            icon="🕐"
            wide
            loading={loading}
            subtitle={slots.length > 0 ? t('slot.count', { count: slots.length }) : t('slot.unset')}
        >
            <style>{`
                .is-hint { font-size: .78rem; color: var(--text-secondary, #999); margin: 0 0 12px; line-height: 1.6; word-break: keep-all; }
                .is-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; padding: 10px 0; border-bottom: 1px solid var(--border-color, #f1f1f1); }
                .is-main { display: flex; align-items: center; gap: 10px; flex: 1; min-width: 200px; }
                .is-days { display: inline-flex; gap: 3px; flex-wrap: wrap; }
                .is-day { box-sizing: border-box; width: 30px; height: 30px; padding: 0; border: 1px solid var(--border-color, #ddd); border-radius: 8px; background: none; color: var(--text-secondary, #aaa); font-family: inherit; font-size: .8rem; font-weight: 700; cursor: pointer; }
                .is-day.on { background: var(--accent-bg); border-color: var(--accent); color: var(--accent); }
                .is-day:disabled { opacity: .5; cursor: default; }
                .is-ranges { flex-basis: 100%; font-size: .78rem; color: var(--text-secondary, #aaa); line-height: 1.5; }
                .is-time { font-size: 1.05rem; font-weight: 800; color: var(--text-primary, #222); min-width: 62px; }
                .is-label { font-weight: 700; color: var(--text-primary, #333); font-size: .92rem; }
                .is-range { flex: 1; font-size: .78rem; color: var(--text-secondary, #aaa); }
                .is-add { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding-top: 12px; }
                .is-add input { box-sizing: border-box; height: 40px; padding: 0 10px; font-size: .95rem; border: 1px solid var(--border-color, #ccc); border-radius: 8px; background: var(--bg-color, #fff); color: var(--text-primary, #222); font-family: inherit; }
                .is-add input.name { flex: 1; min-width: 140px; }
                .is-btn { box-sizing: border-box; height: 40px; padding: 0 16px; font-size: .88rem; font-weight: 700; border: none; border-radius: 8px; background: var(--accent, #1a73e8); color: #fff; cursor: pointer; font-family: inherit; }
                .is-btn.ghost { height: 34px; background: none; border: 1px solid var(--border-color, #ddd); color: var(--text-secondary, #999); }
            `}</style>

            {/* 회차는 직원 화면이 시각으로 자동으로 고른다. 조금 늦어도 다음 회차와의 가운데까지는 원래 회차다.
                회차가 없는 요일은 미운영일로 보고 알림을 보내지 않는다. 회차를 바꿔도 이미 낸 기록은 그대로다. */}
            <p className="is-hint">{t('slot.hint', { work })}</p>

            {!loading && slots.length === 0 && (
                <p className="is-hint">
                    <b>{t('slot.emptyTitle')}</b> {t('slot.emptyBody', { work })} {emptyHint}
                </p>
            )}

            {slots.map((s) => (
                <div className="is-row" key={s.id}>
                    <span className="is-main">
                        <span className="is-time">{s.run_at}</span>
                        <span className="is-label">{localizeSlotLabel(s.label, s.slot_key)}</span>
                    </span>
                    <TranslationInputs
                        name={s.label}
                        en={s.label_en}
                        vi={s.label_vi}
                        maxLength={50}
                        onSave={(patch) => void saveTranslation(s, patch)}
                    />
                    <DayPicker days={s.days} disabled={busyId === s.id} onToggle={(d) => void changeDays(s, d)} />
                    <button className="is-btn ghost" onClick={() => remove(s)}>
                        {t('slot.removeButton')}
                    </button>
                    {/* 요일마다 함께 도는 회차가 달라 범위도 다를 수 있다. 같은 범위끼리 묶어 서버가 내려준다. */}
                    <span className="is-ranges">
                        {(s.ranges ?? [])
                            .map(
                                (/** @type {any} */ r) =>
                                    `${s.ranges.length > 1 || r.days !== ALL_DAYS ? `${daysLabel(r.days)} ` : ''}${r.from} ~ ${r.until}`,
                            )
                            .join(' · ')}
                    </span>
                </div>
            ))}

            <p className="is-hint">{t('slot.alertHint', { work })}</p>

            <div className="is-add">
                <input
                    type="time"
                    value={time}
                    onChange={(e) => setTime(e.target.value)}
                    aria-label={t('slot.timeAria', { work })}
                />
                <input
                    className="name"
                    value={name}
                    maxLength={20}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t('slot.namePlaceholder')}
                    aria-label={t('slot.nameAria')}
                />
                <DayPicker days={newDays} onToggle={(d) => setNewDays((prev) => toggleDay(prev, d))} />
                <button className="is-btn" onClick={add}>
                    {t('slot.add')}
                </button>
            </div>
        </StatCard>
    );
}

export default SlotSchedule;
