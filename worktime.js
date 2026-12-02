/* Shared calculation logic for local preview and the later hosted app. */
(function (root) {
  "use strict";
  function months(from, to) {
    var result = [], cursor = from.slice(0, 7), end = to.slice(0, 7);
    while (cursor && cursor <= end) {
      result.push(cursor);
      var parts = cursor.split('-').map(Number);
      cursor = parts[0] + (parts[1] === 12 ? 1 : 0) + '-' + String(parts[1] === 12 ? 1 : parts[1] + 1).padStart(2, '0');
    }
    return result;
  }
  function ruleFor(settings, month) {
    return ((settings && settings.rules) || []).filter(function (r) { return r.from <= month; })
      .sort(function (a, b) { return b.from.localeCompare(a.from); })[0] || null;
  }
  function daysInMonth(month) {
    var parts = month.split('-').map(Number);
    var count = new Date(parts[0], parts[1], 0).getDate();
    return Array.from({length:count}, function (_, i) { return month + '-' + String(i + 1).padStart(2, '0'); });
  }
  function iso(date) {
    return date.getFullYear() + '-' + String(date.getMonth()+1).padStart(2,'0') + '-' + String(date.getDate()).padStart(2,'0');
  }
  function weekBounds(day) {
    var parts = day.split('-').map(Number), date = new Date(parts[0],parts[1]-1,parts[2]);
    date.setDate(date.getDate() - (date.getDay()+6)%7);
    var start = iso(date); date.setDate(date.getDate()+6);
    return {start:start, end:iso(date)};
  }
  function isWeeklyWork(rule) { return Boolean(rule && rule.mode === 'work' && rule.targetMode === 'weekly'); }
  function ownerMonth(settings, day) {
    return isWeeklyWork(ruleFor(settings, day.slice(0,7))) ? weekBounds(day).start.slice(0,7) : day.slice(0,7);
  }
  function validTarget(value) { return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null; }
  function weeklyGroup(settings, monday) {
    var selected = null;
    for (var i = 0; i < 7; i++) {
      var d = new Date(Number(monday.slice(0,4)), Number(monday.slice(5,7))-1, Number(monday.slice(8,10))+i);
      var date = iso(d), rule = ruleFor(settings, date.slice(0,7));
      if (isWeeklyWork(rule)) { selected = selected || rule; }
    }
    return selected;
  }
  function weekTarget(settings, monday) {
    var rule = weeklyGroup(settings, monday);
    return rule ? validTarget(rule.target) : null;
  }
  function weekResult(entries, settings, day, entryMinutes, today) {
    var bounds = weekBounds(day), target = weekTarget(settings, bounds.start);
    var actual = Object.keys(entries).reduce(function (sum,date) {
      return date >= bounds.start && date <= bounds.end && (!today || date <= today) && isWeeklyWork(ruleFor(settings, date.slice(0,7))) ? sum + entryMinutes(entries[date]) : sum;
    },0);
    return {start:bounds.start,end:bounds.end,ownerMonth:bounds.start.slice(0,7),actual:actual,target:target,balance:target === null ? null : actual-target};
  }
  function dayTarget(rule, date) {
    if (!rule || rule.mode !== 'work' || rule.targetMode !== 'daily') return null;
    var overrides = rule.dayTargets || {}, parts = date.split('-').map(Number);
    var weekday = new Date(parts[0], parts[1] - 1, parts[2]).getDay();
    var value = Object.prototype.hasOwnProperty.call(overrides, date) ? overrides[date] : (rule.weekdays || {})[weekday];
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
  }
  function dayResult(entries, settings, date, entryMinutes, today) {
    var rule = ruleFor(settings, date.slice(0,7));
    var future = Boolean(today && date > today);
    var actual = !future && entries[date] ? entryMinutes(entries[date]) : 0;
    var target = dayTarget(rule, date);
    return {mode:rule && rule.mode, actual:actual, target:target, future:future,
      balance: future || !rule || (rule.mode === 'work' && target === null) ? null : actual - (target || 0)};
  }
  function monthResult(entries, settings, month, entryMinutes, today) {
    var rule = ruleFor(settings, month), known = Boolean(rule), unknownEntry = false;
    var actual = Object.keys(entries).reduce(function (sum, day) {
      if (today && day > today) return sum;
      var dateRule = ruleFor(settings, day.slice(0,7));
      if (!dateRule) { if (day.slice(0,7) === month) { known = false; unknownEntry = true; return sum + entryMinutes(entries[day]); } return sum; }
      return ownerMonth(settings, day) === month ? sum + entryMinutes(entries[day]) : sum;
    }, 0);
    var target = 0, targetKnown = Boolean(rule), hasTarget = false, modes = {};
    // Non-weekly targets belong to their calendar month. Daily targets accrue per day;
    // fixed/month targets remain a full configured target for each active month.
    daysInMonth(month).forEach(function (date) {
      var dateRule = ruleFor(settings, date.slice(0,7));
      if (!dateRule) { targetKnown = false; return; }
      if (dateRule.mode !== 'work') return;
      if (dateRule.targetMode === 'daily') {
        var daily = dayTarget(dateRule, date);
        if (daily === null) targetKnown = false;
        else { target += daily; hasTarget = true; modes.work = true; }
      }
    });
    if (rule && rule.mode === 'work' && rule.targetMode && rule.targetMode !== 'daily' && rule.targetMode !== 'weekly') {
      var monthly = rule.targetMode === 'fixed' || rule.targetMode === 'month' ? validTarget(rule.target) : validTarget((rule.targets || {})[month]);
      if (monthly === null) targetKnown = false;
      else { target += monthly; hasTarget = true; modes.work = true; }
    }
    // Scan the six days on either side so weeks owned by this month are found
    // even when their first weekly-work day crosses a calendar boundary.
    var start = new Date(Number(month.slice(0,4)), Number(month.slice(5,7))-1, 1);
    start.setDate(start.getDate()-6);
    var finish = new Date(Number(month.slice(0,4)), Number(month.slice(5,7)), 6);
    var cursor = new Date(start);
    while (cursor <= finish) {
      var date = iso(cursor);
      if (weekBounds(date).start === date && date.slice(0,7) === month) {
        var weeklyRule = weeklyGroup(settings, date);
        if (weeklyRule) {
          var weekly = validTarget(weeklyRule.target);
          if (weekly === null) targetKnown = false;
          else { target += weekly; hasTarget = true; modes.work = true; }
        }
      }
      cursor.setDate(cursor.getDate()+1);
    }
    if (!hasTarget && rule && rule.mode === 'work' && rule.targetMode === 'weekly') targetKnown = false;
    var finalTarget = targetKnown && hasTarget ? target : null;
    return { month: month, mode: modes.work ? 'work' : rule && rule.mode, actual: actual, target: finalTarget,
      balance: unknownEntry || (!known && !modes.work) || (!targetKnown && (modes.work || (rule && rule.mode === 'work'))) ? null : (finalTarget === null ? actual : actual - finalTarget) };
  }
  function period(entries, settings, from, to, entryMinutes, today) {
    var rows = months(from, to).map(function (month) { return monthResult(entries, settings, month, entryMinutes, today); });
    return { rows: rows, balance: rows.some(function (r) { return r.balance === null; }) ? null : rows.reduce(function (s, r) { return s + r.balance; }, 0) };
  }
  var api = { months: months, days:daysInMonth, weekBounds:weekBounds, ownerMonth:ownerMonth, week:weekResult, ruleFor: ruleFor, dayTarget:dayTarget, day:dayResult, month: monthResult, period: period };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Worktime = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
