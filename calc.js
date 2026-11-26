// 엑셀 '근무스케쥴 입력.xlsx'의 계산식을 옮긴 것. 시각은 자정 기준 '분', 시간 합계는 '시간' 단위.
(function (root) {
  'use strict';

  const DOW = ['일', '월', '화', '수', '목', '금', '토'];
  const pad = n => String(n).padStart(2, '0');
  const dateKey = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  const monthKey = (y, m) => `${y}-${pad(m)}`;

  function defaultSettings() {
    const day = () => ({ start: 420, end: 1320, exStart: null, exEnd: null, note: '' });
    return {
      name: '', ratio: 1.5, holStart: 420, holEnd: 1320, max: 8, unit: 0.5,
      satPremium: false, premiumCap: 8, useBreak: true,
      week: [day(), day(), day(), day(), day(), day(), day()], // 일(0) ~ 토(6)
    };
  }

  // 하루의 이용 가능 시간과 차감 배율
  function dayInfo(y, m, d, settings, holidays) {
    const key = dateKey(y, m, d);
    const dow = new Date(y, m - 1, d).getDay();
    const holiday = holidays.find(h => h.date === key);
    const w = settings.week[dow];
    const start = holiday ? settings.holStart : w.start;
    const end = holiday ? settings.holEnd : w.end;
    let excluded = 0;
    if (!holiday && w.exStart != null && w.exEnd != null) {
      excluded = Math.max(0, Math.min(w.exEnd, end) - Math.max(w.exStart, start)) / 60;
    }
    const span = Math.max(0, (end - start) / 60 - excluded);
    const brk = !settings.useBreak ? 0 : span >= 9 ? 1 : span >= 4.5 ? 0.5 : 0;
    const premium = !!holiday || dow === 0 || (dow === 6 && settings.satPremium);
    return {
      key, day: d, dow, holiday: holiday ? holiday.name : null,
      ratio: premium ? settings.ratio : 1,
      avail: Math.max(0, Math.min(settings.max, (end - start) / 60 - excluded - brk)),
    };
  }

  // 배정시간에서 빠지는 시간 (할증은 하루 premiumCap 시간까지만)
  function cost(hours, ratio, settings) {
    if (ratio <= 1) return hours;
    return ratio * Math.min(hours, settings.premiumCap) + Math.max(0, hours - settings.premiumCap);
  }

  // 완성된 구간만 합산
  function usedHours(segs) {
    return (segs || []).reduce((sum, [s, e]) =>
      s == null || e == null ? sum : sum + Math.max(0, e - s) / 60, 0);
  }

  function segmentProblems(segs, avail, settings) {
    const out = [];
    const done = [];
    (segs || []).forEach(([s, e], i) => {
      const n = '①②③'[i];
      if (s == null && e == null) return;
      if (s == null || e == null) { out.push(`${n} 시작/종료 중 하나가 비어 있습니다`); return; }
      if (e <= s) { out.push(`${n} 종료가 시작보다 빠르거나 같습니다`); return; }
      if ((e - s) / 60 > settings.max) out.push(`${n} 한 구간이 ${settings.max}시간을 넘습니다`);
      if (done.some(([a, b]) => s < b && a < e)) out.push(`${n} 다른 구간과 시간이 겹칩니다`);
      done.push([s, e]);
    });
    if (usedHours(segs) > avail + 1e-9) out.push(`이용 가능 시간(${avail}h)을 넘었습니다`);
    return out;
  }

  // 한 달 전체 계산. entries: { 'YYYY-MM-DD': [[s,e],[s,e],[s,e]] }
  function monthResult(y, m, budget, settings, holidays, entries) {
    const count = new Date(y, m, 0).getDate();
    const days = [];
    for (let d = 1; d <= count; d++) days.push(dayInfo(y, m, d, settings, holidays));

    const unit = settings.unit > 0 ? settings.unit : 0.5;
    const normal = days.filter(x => x.ratio === 1);
    const premium = days.filter(x => x.ratio > 1);
    const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);

    // 조건(총 사용량 <= 한도)을 만족하는 가장 큰 하루 기준시간
    function level(list, limit, f) {
      let best = 0;
      for (let i = 0; i * unit <= 24 + 1e-9; i++) {
        const L = i * unit;
        if (sum(list, x => f(Math.min(x.avail, L), x)) <= limit + 1e-9) best = L;
      }
      return best;
    }

    // 기준시간을 배분한 뒤, 남는 시간은 앞 날짜부터 1단위씩 추가
    function distribute(list, L, extraDays) {
      let n = 0;
      list.forEach(x => {
        x.rec = Math.min(x.avail, L);
        if (x.avail > L && ++n <= extraDays) x.rec = Math.min(x.avail, L + unit);
        x.recCost = cost(x.rec, x.ratio, settings);
      });
    }

    const nLevel = level(normal, budget, h => h);
    const nUsed = sum(normal, x => Math.min(x.avail, nLevel));
    distribute(normal, nLevel, Math.floor((budget - nUsed) / unit + 1e-6));

    const remain = budget - sum(normal, x => x.rec);
    const premiumCost = (h, x) => cost(h, x.ratio, settings);
    const pLevel = level(premium, remain, premiumCost);
    const pUsed = sum(premium, x => premiumCost(Math.min(x.avail, pLevel), x));
    distribute(premium, pLevel, Math.floor((remain - pUsed) / (unit * settings.ratio) + 1e-6));

    days.forEach(x => {
      x.segs = entries[x.key] || [];
      x.used = usedHours(x.segs);
      x.usedCost = cost(x.used, x.ratio, settings);
      x.problems = segmentProblems(x.segs, x.avail, settings);
    });

    const used = sum(days, x => x.used);
    const usedCost = sum(days, x => x.usedCost);
    const rec = sum(days, x => x.rec);
    const recCost = sum(days, x => x.recCost);

    // 시나리오 비교: ① 평일 우선(추천) ② 주말·공휴일 우선 ③ 현재 입력
    const pHours = Math.min(sum(premium, x => x.avail), budget / settings.ratio);
    const nHours = Math.max(0, Math.min(sum(normal, x => x.avail), budget - pHours * settings.ratio));
    const scenario = (name, a, b, total) => ({ name, normal: a, premium: b, hours: a + b, cost: total, remain: budget - total });

    return {
      days, budget, used, usedCost, rec, recCost,
      remain: budget - usedCost,
      rate: budget ? usedCost / budget : 0,
      recRemain: budget - recCost,
      scenarios: [
        scenario('평일 우선 (추천)', sum(normal, x => x.rec), sum(premium, x => x.rec), recCost),
        scenario('주말·공휴일 우선', nHours, pHours, nHours + pHours * settings.ratio),
        scenario('현재 입력', sum(normal, x => x.used), sum(premium, x => x.used), usedCost),
      ],
    };
  }

  const api = { DOW, pad, dateKey, monthKey, defaultSettings, dayInfo, cost, usedHours, segmentProblems, monthResult };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Calc = api;
})(this);
